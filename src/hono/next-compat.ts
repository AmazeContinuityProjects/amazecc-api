/**
 * Minimal stand-ins for the Next.js request/response helpers this codebase
 * used, so route-handler bodies can move to Hono unchanged.
 *
 * `NextRequest` is a real Request with `nextUrl` attached by the Hono mount
 * wrapper (src/hono/mount.ts). `NextResponse` covers the members the code
 * actually used: json(), next() and the constructor.
 */
export const NextRequest = Request;
export type NextRequest = Request & { nextUrl: URL };

export class NextResponse extends Response {
  /**
   * Returns a real NextResponse, not a bare Response: route modules guard auth
   * with `if (x instanceof NextResponse) return x`, so the identity matters.
   */
  static json<T>(body: T, init?: ResponseInit): NextResponse {
    const response = Response.json(body, init);
    return new NextResponse(response.body, response);
  }

  /**
   * Pass-through response for the legacy Next middleware. The
   * `x-middleware-next` header is part of Next's middleware protocol: without
   * it the router treats this as the final response and never reaches the
   * route handler.
   */
  static next(init?: ResponseInit): NextResponse {
    const headers = new Headers(init?.headers);
    headers.set("x-middleware-next", "1");
    return new NextResponse(null, { ...init, status: 200, headers });
  }
}

/**
 * Runs work after the response has been sent.
 *
 * Next.js provides a request-scoped `after()`; Hono on Node does not, so this
 * schedules on the macrotask queue instead. Errors are logged, never thrown.
 */
export function after(fn: () => unknown | Promise<unknown>): void {
  setImmediate(() => {
    Promise.resolve()
      .then(fn)
      .catch((err: unknown) => {
        console.error("[after] background task failed:", err instanceof Error ? err.message : String(err));
      });
  });
}
