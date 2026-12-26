import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ identify: vi.fn(), query: vi.fn(), migrate: vi.fn() }));
vi.mock("@/lib/socialCaller", async (original) => ({
  ...(await original<typeof import("@/lib/socialCaller")>()),
  identifyCaller: m.identify,
}));
vi.mock("@/lib/db", () => ({ getDbPool: () => ({ query: m.query }) }));
vi.mock("@/lib/promoteHash", () => ({ migrateLegacyPromotions: m.migrate }));
import { POST } from "./route";

let n = 0;
const like = (body: unknown) =>
  POST(
    new Request("https://api.amazecc.com/api/club-admin/feed/promote", {
      method: "POST",
      headers: { "x-forwarded-for": `10.0.0.${n++}` },
      body: JSON.stringify(body),
    })
  );

describe("liking a club post", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.identify.mockResolvedValue({ ok: true, caller: { regNo: "25BCE0001" } });
    m.migrate.mockImplementation(async (_pool, regNo) => `hash:${regNo}`);
    m.query.mockResolvedValue({ rowCount: 0 });
  });

  it("refuses someone who only types a register number", async () => {
    m.identify.mockResolvedValue({ ok: false, status: 400, error: "missing_credentials" });
    const res = await like({ post_id: "p1", vtop_id: "25BCE9999" });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ success: false, error: "Sign in to like posts." });
    expect(m.query).not.toHaveBeenCalled();
  });

  it("likes as the signed-in student, whatever register number the body holds", async () => {
    const res = await like({ post_id: "p1", vtop_id: "25BCE9999" });
    expect(await res.json()).toEqual({ success: true, promoted: true });
    expect(m.migrate).toHaveBeenCalledWith(expect.anything(), "25BCE0001");
    for (const [, params] of m.query.mock.calls) expect(params).toEqual(["p1", "hash:25BCE0001"]);
  });

  it("takes the like back the second time", async () => {
    m.query.mockResolvedValue({ rowCount: 1 });
    expect(await (await like({ post_id: "p1" })).json()).toEqual({ success: true, promoted: false });
    expect(m.query).toHaveBeenCalledTimes(1);
  });

  it("says so when the sign-in expired or VTOP is down", async () => {
    m.identify.mockResolvedValue({ ok: false, status: 401, error: "vtop_session_expired" });
    expect((await like({ post_id: "p1" })).status).toBe(401);
    m.identify.mockResolvedValue({ ok: false, status: 502, error: "vtop_unavailable" });
    const down = await like({ post_id: "p1" });
    expect(down.status).toBe(502);
    expect((await down.json()).error).toMatch(/VTOP isn't answering/);
    expect(m.query).not.toHaveBeenCalled();
  });

  it("needs a post", async () => {
    expect((await like({})).status).toBe(400);
    expect((await like({ post_id: { a: 1 } })).status).toBe(400);
    expect(m.identify).not.toHaveBeenCalled();
  });
});
