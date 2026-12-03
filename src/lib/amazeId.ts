/**
 * Amaze ID verification for the traditional API.
 *
 * auth.amazecc.com (the amazecc-auth worker) owns users and sessions via
 * Better Auth. This host has no D1 binding, so instead of reading AUTH_DB
 * directly we ask the auth origin to resolve the session for us. The signed
 * session cookie is checked locally with the shared BETTER_AUTH_SECRET first,
 * so a forged cookie never costs an upstream round-trip.
 *
 * Clients send either:
 *   - `Authorization: Bearer <token>` (token may be `<id>.<signature>`), or
 *   - the Better Auth session cookie `better-auth.session_token=<token>`.
 *
 * Amaze ID sessions are stateless from this host's point of view: role and
 * granular permissions come from the user record at auth.amazecc.com, which is
 * why admin grants no longer need a row in the local admin_users table.
 */
import crypto from "crypto";
import { parsePermissions } from "./permissions";

const AUTH_BASE_DEFAULT = "https://auth.amazecc.com";
const SESSION_COOKIE = "better-auth.session_token";

export interface AmazeIdIdentity {
  id: string;
  email: string;
  name: string;
  role: "superadmin" | "admin" | "user";
  permissions: string[];
  vtopRegNo: string | null;
}

function authBase(): string {
  return (process.env.AUTH_BASE_URL || AUTH_BASE_DEFAULT).replace(/\/+$/, "");
}

function headerToken(req: Request): string | null {
  const auth = req.headers.get("authorization") ?? "";
  const match = /^(?:Bearer|DPoP)\s+(\S+)$/i.exec(auth);
  if (match) return match[1]!;
  const cookie = req.headers.get("cookie") ?? "";
  for (const part of cookie.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === SESSION_COOKIE) {
      try {
        return decodeURIComponent(part.slice(eq + 1).trim());
      } catch {
        return part.slice(eq + 1).trim();
      }
    }
  }
  return null;
}

/**
 * Better Auth signs session cookies as `<token>.<base64(HMAC-SHA256)>`.
 * When the shared secret is configured we verify that signature locally.
 * When it is absent we defer entirely to auth.amazecc.com (fail closed there).
 */
function signatureValid(signed: string): boolean {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) return true;
  const dot = signed.lastIndexOf(".");
  if (dot <= 0 || dot === signed.length - 1) return false;
  const value = signed.slice(0, dot);
  const signature = signed.slice(dot + 1);
  // better-auth's makeSignature() is HMAC-SHA256 encoded with btoa() (standard
  // base64, with padding), not base64url.
  const expected = crypto.createHmac("sha256", secret).update(value).digest("base64");
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Resolve a session against auth.amazecc.com. Returns null for any failure. */
export async function verifyAmazeSession(req: Request): Promise<AmazeIdIdentity | null> {
  const token = headerToken(req);
  if (!token || !signatureValid(token)) return null;

  try {
    const res = await fetch(`${authBase()}/api/auth/get-session`, {
      method: "GET",
      headers: { Cookie: `${SESSION_COOKIE}=${encodeURIComponent(token)}`, Accept: "application/json" },
      // A slow auth origin must not stall an API request indefinitely.
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as { session?: { expiresAt?: string }; user?: Record<string, unknown> } | null;
    const session = payload?.session;
    const user = payload?.user;
    if (!session || !user) return null;
    if (session.expiresAt && new Date(session.expiresAt).getTime() <= Date.now()) return null;

    const role = user.role === "superadmin" || user.role === "admin" ? user.role : "user";
    const vtopRegNo = typeof user.vtopRegNo === "string" ? user.vtopRegNo : null;
    return {
      id: String(user.id ?? ""),
      email: String(user.email ?? ""),
      name: String(user.name ?? ""),
      role,
      permissions: role === "superadmin" ? [] : parsePermissions(typeof user.permissions === "string" ? user.permissions : null),
      vtopRegNo,
    };
  } catch {
    return null;
  }
}
