import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ verify: vi.fn(), query: vi.fn() }));
vi.mock("@/lib/amazeId", () => ({ verifyAmazeSession: m.verify }));
vi.mock("@/lib/db", () => ({ getDbPool: () => ({ query: m.query }) }));
import { signCabshareToken, requireCabshareUser } from "@/lib/cabshareAuth";
import { requireClubAuth, signClubToken } from "@/lib/clubAuth";
import { POST as cabshareAuth } from "./cabshare/auth/route";
import { GET as myClubs } from "./club-admin/my-clubs/route";
import { PATCH as setPhone } from "./profile/phone/route";
import { POST as upload } from "./qbank/upload/route";

const REG = "25BCE0001";
const req = (body: unknown = {}, headers: Record<string, string> = { authorization: "DPoP t" }, method = "POST") =>
  new Request("https://api.amazecc.com/x", { method, headers, ...(method === "GET" ? {} : { body: JSON.stringify(body) }) });

describe("routes that accept Amaze ID", () => {
  beforeEach(() => {
    vi.stubEnv("ADMIN_SECRET", "test-only");
    m.verify.mockReset().mockResolvedValue({ id: "u", name: "Self Chosen", vtopRegNo: REG.toLowerCase() });
    m.query.mockReset().mockResolvedValue({ rows: [] });
  });

  it("cab-share: signs in without VTOP and asks for a phone number", async () => {
    m.query.mockResolvedValue({ rows: [{ user_id: 1, name: REG, phone_number: "", reg_number: REG }] });
    const res = await cabshareAuth(req());
    expect(await res.json()).toMatchObject({ success: true, phone_required: true, user: { reg_number: REG } });
    expect(m.query.mock.calls[0][1]).toEqual([REG]);
  });

  it("cab-share: separates signed out from not linked", async () => {
    m.verify.mockResolvedValue(null);
    expect((await cabshareAuth(req())).status).toBe(401);
    m.verify.mockResolvedValue({ vtopRegNo: null });
    const res = await cabshareAuth(req());
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "profile_incomplete" });
    expect(m.query).not.toHaveBeenCalled();
  });

  it("cab-share: accepts Amaze ID and the older token", async () => {
    m.query.mockResolvedValue({ rows: [{ user_id: 7, reg_number: REG }] });
    expect(await requireCabshareUser(req())).toEqual({ user_id: 7, reg_number: REG });
    expect(m.query.mock.calls[0][1]).toEqual([REG]);
    m.verify.mockClear();
    const old = req({}, { authorization: `Bearer ${signCabshareToken("24BCE0002")}` });
    await requireCabshareUser(old);
    expect(m.query.mock.calls[1][1]).toEqual(["24BCE0002"]);
    expect(m.verify).not.toHaveBeenCalled();
  });

  it("phone: cleans, clears and rejects numbers", async () => {
    expect(await (await setPhone(req({ phone_number: "+91 98765 43210" }, undefined, "PATCH"))).json()).toEqual({
      success: true,
      phone_number: "9876543210",
    });
    expect(m.query.mock.calls[0][1]).toEqual([REG, "9876543210"]);
    expect(await (await setPhone(req({ phone_number: null }, undefined, "PATCH"))).json()).toMatchObject({ phone_number: null });
    for (const phone_number of ["12345", undefined, 9876543210]) {
      expect((await setPhone(req({ phone_number }, undefined, "PATCH"))).status).toBe(400);
    }
    m.verify.mockResolvedValue(null);
    expect((await setPhone(req({ phone_number: "9876543210" }, undefined, "PATCH"))).status).toBe(401);
    expect(m.query).toHaveBeenCalledTimes(2);
  });

  it("clubs: reads roles live and limits the caller to their clubs", async () => {
    m.query.mockResolvedValue({ rows: [{ club_id: "a", role: "representative" }] });
    expect(await requireClubAuth(req())).toMatchObject({ vtop_id: REG, club_id: "a" });
    const other = await requireClubAuth(req({}, { authorization: "DPoP t", "x-club-id": "b" }));
    expect(other).toMatchObject({ status: 403 });
    expect(await (await myClubs(req({}, undefined, "GET"))).json()).toMatchObject({ clubs: [{ club_id: "a" }], isSuperRep: false });
    m.query.mockResolvedValue({ rows: [] });
    expect(await requireClubAuth(req())).toMatchObject({ status: 403 });
    m.verify.mockResolvedValue(null);
    expect(await requireClubAuth(req())).toMatchObject({ status: 401 });
  });

  it("clubs: still accepts the older club token", async () => {
    const token = signClubToken(REG, [{ club_id: "a", role: "representative" }]);
    expect(await requireClubAuth(req({}, { authorization: `Bearer ${token}` }))).toMatchObject({ club_id: "a" });
    expect(m.verify).not.toHaveBeenCalled();
  });

  it("question papers: records the signed-in uploader, not the one in the body", async () => {
    m.query.mockResolvedValue({ rows: [{ source_id: 1 }] });
    const paper = { courseCode: "X", title: "T", fileUrl: "https://example.com/a.pdf", uploaderRegNo: "99ZZZ9999" };
    await upload(req(paper) as never);
    expect(m.query.mock.calls[0][1]).toContain(REG.toLowerCase());
    expect(m.query.mock.calls[0][1]).not.toContain("99ZZZ9999");
  });
});
