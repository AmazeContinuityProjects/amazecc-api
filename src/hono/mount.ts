/**
 * Mounts a Next-style route module (exported GET/POST/... functions taking a
 * Request) onto a Hono app.
 *
 * Handlers keep their original signature, including the optional second
 * argument with a promise of dynamic params, so they can move over unchanged.
 */
import type { Hono } from "hono";
import type { NextRequest } from "./next-compat";

type NextContext = { params: Promise<Record<string, string>> };
type NextHandler = (req: NextRequest, context?: NextContext) => unknown;

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"] as const;

export function mountNextRoute(app: Hono, path: string, mod: Record<string, unknown>): void {
  for (const method of METHODS) {
    const handler = mod[method];
    if (typeof handler !== "function") continue;

    app.on(method, path, async (c) => {
      const req = c.req.raw as NextRequest;
      req.nextUrl = new URL(req.url);
      const params = c.req.param();

      const result = await (handler as NextHandler)(req, { params: Promise.resolve(params) });
      if (result instanceof Response) return result;
      // Match Next: a handler that returns nothing is a server bug, not a 200.
      return new Response(`Route handler for ${method} ${path} returned no Response`, { status: 500 });
    });
  }
}
