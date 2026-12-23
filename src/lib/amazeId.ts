/**
 * Amaze ID verification for the traditional API.
 *
 * auth.amazecc.com (the amazecc-auth worker) owns users and sessions via
 * Better Auth. This host has no D1 binding, so instead of reading AUTH_DB
 * directly we ask the auth origin to resolve the session for us. The signed
 * session cookie is checked locally with the shared BETTER_AUTH_SECRET first,
 * so a forged cookie never costs an upstream round-trip.
 *
 * Clients send one of:
 *   - `Authorization: DPoP <access token>` plus a `DPoP` proof header (the app).
 *     auth.amazecc.com checks the token and the one-time proof,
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
  const match = /^Bearer\s+(\S+)$/i.exec(auth);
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

/** Public addresses of this API. A proof is only good for the address it was made for. */
function publicOrigins(): string[] {
  return (process.env.API_PUBLIC_ORIGINS || "https://api.amazecc.com,https://backup.amazecc.com")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

/**
 * The public URL the client called. TLS ends at the proxy, so `req.url` has the
 * wrong scheme here. The Host header only picks from our own addresses: trusting
 * it would accept a proof the student made for some other site.
 */
function publicUrl(req: Request): string | null {
  const url = new URL(req.url);
  const host = (req.headers.get("host") ?? url.host).toLowerCase();
  const origin = publicOrigins().find((o) => URL.canParse(o) && new URL(o).host === host);
  return origin ? `${origin}${url.pathname}` : null;
}

function toIdentity(user: Record<string, unknown>): AmazeIdIdentity {
  const role = user.role === "superadmin" || user.role === "admin" ? user.role : "user";
  return {
    id: String(user.id ?? ""),
    email: String(user.email ?? ""),
    name: String(user.name ?? ""),
    role,
    permissions:
      role === "superadmin" ? [] : parsePermissions(typeof user.permissions === "string" ? user.permissions : null),
    vtopRegNo: typeof user.vtopRegNo === "string" ? user.vtopRegNo : null,
  };
}

async function verifyDpopToken(req: Request, token: string): Promise<AmazeIdIdentity | null> {
  const proof = req.headers.get("dpop");
  const url = publicUrl(req);
  if (!proof || !url) return null;
  try {
    const res = await fetch(`${authBase()}/api/auth/token/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ token, proof, method: req.method, url }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.error(`[amaze-id] token check failed: HTTP ${res.status}`);
      return null;
    }
    const payload = (await res.json()) as { active?: boolean; user?: Record<string, unknown> } | null;
    return payload?.active === true && payload.user ? toIdentity(payload.user) : null;
  } catch (err) {
    console.error("[amaze-id] token check failed:", err instanceof Error ? err.message : "unknown error");
    return null;
  }
}

// A proof works once, but a request may be checked more than once on its way through.
const checked = new WeakMap<Request, Promise<AmazeIdIdentity | null>>();

/** Resolve the caller's Amaze ID. Returns null for any failure. */
export function verifyAmazeSession(req: Request): Promise<AmazeIdIdentity | null> {
  let result = checked.get(req);
  if (!result) {
    const dpop = /^DPoP\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "");
    result = dpop ? verifyDpopToken(req, dpop[1]!) : verifySession(req);
    checked.set(req, result);
  }
  return result;
}

/** Resolve a session against auth.amazecc.com. Returns null for any failure. */
async function verifySession(req: Request): Promise<AmazeIdIdentity | null> {
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "");
  // better-auth session cookies are signed (`<token>.<signature>`); an OAuth
  // access token (what the admin dashboard sends) is opaque. Check the form we
  // were handed first so neither case pays for a pointless round-trip.
  if (bearer && !bearer[1]!.includes(".")) {
    const identity = await verifyAccessToken(bearer[1]!);
    if (identity) return identity;
  }

  const identity = await verifySessionCookie(req);
  if (identity || !bearer) return identity;
  return verifyAccessToken(bearer[1]!);
}

/** Resolve the Better Auth session cookie (or a signed Bearer session token). */
async function verifySessionCookie(req: Request): Promise<AmazeIdIdentity | null> {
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

    return toIdentity(user);
  } catch {
    return null;
  }
}

/**
 * Resolve an OAuth access token through the auth origin's userinfo endpoint.
 *
 * This host has no AUTH_DB binding (the amazecc-auth D1 database), so it cannot
 * hash-look-up an access token the way the Cloudflare Worker can. userinfo is
 * the OIDC-standard way to ask auth.amazecc.com who the token belongs to; it
 * also carries the RBAC claims (role, permissions) through
 * `customUserInfoClaims`. A revoked or expired token answers non-2xx.
 */
async function verifyAccessToken(token: string): Promise<AmazeIdIdentity | null> {
  try {
    const res = await fetch(`${authBase()}/api/auth/oauth2/userinfo`, {
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const payload = (await res.json()) as Record<string, unknown> | null;
    if (!payload || typeof payload !== "object") return null;
    return toIdentity({
      id: payload.sub,
      email: payload.email,
      name: payload.name,
      role: payload.role,
      permissions: payload.permissions,
      vtopRegNo: payload.vtopRegNo,
    });
  } catch {
    return null;
  }
}
