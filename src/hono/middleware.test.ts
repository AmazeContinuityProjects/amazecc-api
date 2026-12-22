import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { apiHeaders, limitBody, MAX_BODY_BYTES } from "./middleware";
import { mountNextRoute } from "./mount";

const app = new Hono();
app.use("*", apiHeaders);
app.use("*", limitBody);
mountNextRoute(app, "/echo", {
  POST: async (req: Request) => Response.json({ length: (await req.text()).length }),
});

/** A chunked body: no Content-Length, so the limit must count bytes itself. */
function stream(bytes: number): ReadableStream<Uint8Array> {
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0;
  return new ReadableStream({
    pull(controller) {
      if (sent >= bytes) return controller.close();
      controller.enqueue(chunk);
      sent += chunk.length;
    },
  });
}
const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  app.request("/echo", { method: "POST", body, headers, duplex: "half" } as RequestInit);

describe("request size limit", () => {
  it("passes normal bodies to the route unchanged", async () => {
    const res = await post("hello", { "Content-Length": "5" });
    expect([res.status, await res.json()]).toEqual([200, { length: 5 }]);
    const chunked = await post(stream(2 * 1024 * 1024));
    expect([chunked.status, await chunked.json()]).toEqual([200, { length: 2 * 1024 * 1024 }]);
  });

  it("rejects oversized bodies with 413 and CORS headers", async () => {
    const declared = await post("x", { "Content-Length": String(MAX_BODY_BYTES + 1) });
    const chunked = await post(stream(MAX_BODY_BYTES + 1024 * 1024));
    for (const res of [declared, chunked]) {
      expect(res.status).toBe(413);
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    }
  });
});
