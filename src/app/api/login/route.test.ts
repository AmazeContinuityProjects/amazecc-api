import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const vtop = vi.hoisted(() => ({ page: "", fail: false }));
vi.mock("@/lib/clients/VTOPClient", () => ({
  default: () => ({
    post: async () => {
      if (vtop.fail) throw new Error("connection dropped");
      return { status: 302, headers: { location: "/vtop/next", "set-cookie": ["JSESSIONID=secret-cookie"] } };
    },
    get: async () => ({ data: vtop.page }),
  }),
}));
vi.mock("../login/captcha", () => ({
  getCaptcha: async () => ({ captchaBase64: "x", cookies: ["SERVERID=secret-cookie"], csrf: "secret-csrf" }),
}));
vi.mock("../login/solveCaptcha", () => ({ solveCaptcha: async () => "ABC234" }));
vi.mock("@/lib/syncClubs", () => ({ syncClubsBackground: async () => {} }));
vi.mock("@/lib/rateLimit", () => ({
  checkRateLimit: () => ({ allowed: true }),
  getClientIp: () => "test",
  rateLimitResponse: vi.fn(),
}));
import { POST } from "./route";

describe("POST /api/login outcome log", () => {
  const lines: string[] = [];
  const record = (...args: unknown[]) => void lines.push(args.map(String).join(" "));

  beforeEach(() => {
    lines.length = 0;
    vtop.fail = false;
    vi.spyOn(console, "log").mockImplementation(record);
    vi.spyOn(console, "error").mockImplementation(record);
  });
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["<b>Invalid Captcha</b>", 401, "failed: captcha"],
    ["Invalid Username/Password", 401, "failed: password"],
    ["Invalid LoginId/Password", 401, "failed: password"],
    ["change it every 3 months", 200, "failed: password expired"],
    ["something else", 401, "failed: unknown"],
    ['<input name="authorizedidx"><input name="_csrf" value="secret-csrf">', 200, "ok"],
    [null, 502, "failed: error"],
  ])("page %s -> %i, %s", async (page, status, outcome) => {
    vtop.fail = page === null;
    vtop.page = page ?? "";
    const res = await POST(
      new Request("https://api.amazecc.com/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "secret-user", password: "secret-pass" }),
      })
    );
    expect(res.status).toBe(status);
    expect(lines.filter((line) => line.startsWith("[login]"))).toEqual([`[login] ${outcome}`]);
    expect(lines.join(" ")).not.toContain("secret");
  });
});
