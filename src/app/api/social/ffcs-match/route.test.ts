import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ identify: vi.fn(), getEntry: vi.fn(), rosters: vi.fn() }));
vi.mock("@/lib/socialCaller", async (original) => ({
  ...(await original<typeof import("@/lib/socialCaller")>()),
  identifyCaller: m.identify,
}));
vi.mock("@/lib/socialDb", () => ({ ensureSchema: vi.fn(), upsertPerson: vi.fn(), ownerKeyFor: vi.fn() }));
vi.mock("@/lib/ffcsMatchDb", () => ({
  ensureFfcsMatchSchema: vi.fn(),
  getEntry: m.getEntry,
  getClassRosters: m.rosters,
}));
import * as route from "./route";

const semesterId = "CH20262705";
const MINE = "CH2026270500001";
const OTHER = "CH2026270500002";
const classes = (classIds?: string[]) =>
  route.POST(
    new Request("https://api.amazecc.com/api/social/ffcs-match", {
      method: "POST",
      body: JSON.stringify({ op: "classes", semesterId, classIds }),
    })
  );

describe("friend finder class lists", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.identify.mockResolvedValue({ ok: true, caller: { ownerKey: "me", regNo: "25BCE0001", displayName: "Me" } });
    m.getEntry.mockResolvedValue({ classIds: [MINE], discoverable: true });
    m.rosters.mockResolvedValue([{ classId: MINE, students: [] }]);
  });

  it("has no public GET", () => {
    expect("GET" in route).toBe(false);
  });

  it("refuses callers who are not signed in", async () => {
    m.identify.mockResolvedValue({ ok: false, status: 400, error: "missing_credentials" });
    expect((await classes([MINE])).status).toBe(400);
    expect(m.rosters).not.toHaveBeenCalled();
  });

  it("only returns classes the caller shares", async () => {
    expect((await classes([MINE, OTHER])).status).toBe(200);
    expect(m.rosters).toHaveBeenLastCalledWith(semesterId, [MINE]);
    await classes();
    expect(m.rosters).toHaveBeenLastCalledWith(semesterId, [MINE]);
  });

  it("returns nothing for other classes, hidden callers and callers who have not joined", async () => {
    expect(await (await classes([OTHER])).json()).toMatchObject({ success: true, classes: [] });
    m.getEntry.mockResolvedValue({ classIds: [MINE], discoverable: false });
    expect(await (await classes([MINE])).json()).toMatchObject({ classes: [] });
    m.getEntry.mockResolvedValue(null);
    expect(await (await classes()).json()).toMatchObject({ classes: [] });
    expect(m.rosters).not.toHaveBeenCalled();
  });
});
