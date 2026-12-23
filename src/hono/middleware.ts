/**
 * Hono port of the old Next middleware (src/proxy.ts): permissive CORS for the
 * open API plus baseline security headers. Auth travels in the Authorization
 * header or the body, never in cookies, so `*` is safe and credentials are not
 * allowed.
 */
import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";

const ALLOWED_ORIGIN = "*";
const ALLOWED_METHODS = "GET, POST, PUT, DELETE, OPTIONS, PATCH";
const ALLOWED_HEADERS =
  "Content-Type, Authorization, X-Requested-With, X-CSRF-Token, Accept, Accept-Version, Content-Length, Content-MD5, Date, X-Api-Version, X-Club-Id, DPoP";

const RESPONSE_HEADERS: Record<string, string> = {
  // Let cross-origin callers read what they need to save a returned file
  // sensibly - without this the filename is invisible.
  "Access-Control-Expose-Headers": "Content-Disposition, Content-Length, Content-Type",
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Methods": ALLOWED_METHODS,
  "Access-Control-Allow-Headers": ALLOWED_HEADERS,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function applyResponseHeaders(c: Parameters<MiddlewareHandler>[0]): void {
  for (const [name, value] of Object.entries(RESPONSE_HEADERS)) c.header(name, value);
}

export const apiHeaders: MiddlewareHandler = async (c, next) => {
  if (c.req.method === "OPTIONS") {
    return c.body(null, 200, {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": ALLOWED_METHODS,
      "Access-Control-Allow-Headers": ALLOWED_HEADERS,
      "Access-Control-Max-Age": "86400",
    });
  }

  // Before next(): stored as prepared headers and applied even when the
  // handler throws and Hono renders the error response.
  applyResponseHeaders(c);
  try {
    await next();
  } finally {
    // After next(): writes onto the actual response for the normal path.
    applyResponseHeaders(c);
  }
};

/** Every route takes JSON, so this is generous. It stops one request filling memory. */
export const MAX_BODY_BYTES = 10 * 1024 * 1024;

export const limitBody: MiddlewareHandler = bodyLimit({
  maxSize: MAX_BODY_BYTES,
  onError: (c) => c.json({ success: false, error: "Request body too large" }, 413),
});
