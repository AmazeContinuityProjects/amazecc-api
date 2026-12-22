import { beforeEach, describe, expect, it, vi } from "vitest";

const { post, ownerKeyFor } = vi.hoisted(() => ({ post: vi.fn(), ownerKeyFor: vi.fn((reg: string) => `owner:${reg}`) }));
vi.mock("@/lib/clients/VTOPClient", () => ({ default: () => ({ post }), getVtopReferer: () => "https://example.invalid" }));
vi.mock("./socialDb", () => ({ ownerKeyFor }));
vi.mock("./amazeId", () => ({ verifyAmazeSession: vi.fn() }));
import { verifyAmazeSession } from "./amazeId";
import { identifyCaller } from "./socialCaller";

const credentials = { cookies: "test", csrf: "test", authorizedID: "88ABC8888", regNo: "77ABC7777" };

describe("identifyCaller VTOP identity", () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it("derives the identity from the associated profile field", async () => {
    post.mockResolvedValue({ data: '<div><label for="regno">REGISTER NUMBER:</label><label for="no">22BCE1234</label></div>' });
    const result = await identifyCaller(credentials);
    expect(result).toMatchObject({ ok: true, caller: { regNo: "22BCE1234", ownerKey: "owner:22BCE1234" } });
  });
  it("rejects missing or ambiguous fields without using request or application numbers", async () => {
    for (const html of [
      '<table><tr><td>APPLICATION NUMBER</td><td>22BCE1234</td></tr></table>',
      '<div><label for="regno">REGISTER NUMBER:</label><label for="no">22BCE1234</label></div>'.repeat(2),
    ]) {
      post.mockResolvedValue({ data: html });
      expect(await identifyCaller(credentials)).toMatchObject({ ok: false, error: "vtop_identity_unresolved" });
    }
    expect(ownerKeyFor).not.toHaveBeenCalled();
  });
  it("uses a linked Amaze ID without VTOP, and never its self-chosen name", async () => {
    vi.mocked(verifyAmazeSession).mockResolvedValue({ name: "Someone Else", vtopRegNo: "22bce1234" } as never);
    const result = await identifyCaller({}, new Request("https://api.amazecc.com/x"));
    expect(result).toMatchObject({ ok: true, caller: { regNo: "22BCE1234", displayName: "" } });
    expect(post).not.toHaveBeenCalled();
  });
});
