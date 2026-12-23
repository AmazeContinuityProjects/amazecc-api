import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const vtop = vi.hoisted(() => ({ pages: [] as string[], fail: false, logins: 0 }));
vi.mock("@/lib/clients/VTOPClient", () => ({
  default: () => ({
    post: async () => {
      if (vtop.fail) throw new Error("connect ECONNREFUSED 10.0.0.1:443");
      vtop.logins++;
      return { status: 302, headers: { location: "/vtop/next", "set-cookie": ["JSESSIONID=secret-cookie"] } };
    },
    get: async () => ({ data: vtop.pages.length > 1 ? vtop.pages.shift() : vtop.pages[0] }),
  }),
}));
vi.mock("../login/captcha", () => ({
  getCaptcha: async () => ({ captchaBase64: "x", cookies: ["SERVERID=secret-cookie"], csrf: "secret-csrf" }),
  nextCaptcha: async () => ({ captchaBase64: "y", cookies: ["SERVERID=secret-cookie"], csrf: "secret-csrf" }),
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
    vtop.logins = 0;
    vi.spyOn(console, "log").mockImplementation(record);
    vi.spyOn(console, "error").mockImplementation(record);
  });
  afterEach(() => vi.restoreAllMocks());

  const alert = (message: string) => `<span class="text-danger text-center" role="alert"> <strong> ${message} </strong> </span>`;
  const OK = '<input name="authorizedidx"><input name="_csrf" value="secret-csrf">';
  const login = () =>
    POST(
      new Request("https://api.amazecc.com/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "secret-user", password: "secret-pass" }),
      })
    );
  const outcomes = () => lines.filter((line) => line.startsWith("[login]"));

  it.each([
    ["<b>Invalid Captcha</b>", 401, "failed: captcha"],
    ["Invalid Username/Password", 401, "failed: password"],
    ["Invalid LoginId/Password", 401, "failed: password"],
    ["change it every 3 months", 200, "failed: password expired"],
    [alert("Your account is locked"), 401, "failed: locked"],
    ["something else", 401, "failed: unknown"],
    [OK, 200, "ok"],
    [null, 502, "failed: error"],
  ])("page %s -> %i, %s", async (page, status, outcome) => {
    vtop.fail = page === null;
    vtop.pages = [page ?? ""];
    const res = await login();
    expect(res.status).toBe(status);
    expect(outcomes()).toEqual([`[login] ${outcome}`]);
    expect(lines.join(" ")).not.toContain("secret");
  });

  it("tries a second captcha when the first was misread", async () => {
    vtop.pages = [alert("Invalid Captcha"), OK];
    expect((await login()).status).toBe(200);
    expect(vtop.logins).toBe(2);
    expect(outcomes()).toEqual(["[login] ok"]);
  });

  it("stops after two captchas and never repeats a wrong password", async () => {
    vtop.pages = [alert("Invalid Captcha")];
    expect((await login()).status).toBe(401);
    expect(vtop.logins).toBe(2);

    vtop.logins = 0;
    vtop.pages = [alert("Invalid Username/Password")];
    expect((await login()).status).toBe(401);
    expect(vtop.logins).toBe(1);
  });

  it("shows the student what VTOP said, but logs it without who it was about", async () => {
    vtop.pages = [alert("Access closed for SECRET-USER 21ABC1234 a@b.in until Monday")];
    const body = await (await login()).json();
    expect(body.message).toBe("Login failed. VTOP says: Access closed for SECRET-USER 21ABC1234 a@b.in until Monday");
    expect(lines).toContain("[login-message] Access closed for # # # until Monday");
  });

  it("does not show internal error details", async () => {
    vtop.fail = true;
    const body = await (await login()).json();
    expect(body.error).toBe("Could not sign in to VTOP. Please try again.");
  });
});
