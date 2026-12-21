import { describe, expect, it } from "vitest";
import { NextResponse } from "./next-compat";

describe("NextResponse compat", () => {
  it("json() is a real NextResponse, because route auth guards use instanceof", async () => {
    const res = NextResponse.json({ error: "unauthorized" }, { status: 401 });
    expect(res).toBeInstanceOf(NextResponse);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("next() carries the x-middleware-next protocol header", () => {
    expect(NextResponse.next().headers.get("x-middleware-next")).toBe("1");
  });
});
