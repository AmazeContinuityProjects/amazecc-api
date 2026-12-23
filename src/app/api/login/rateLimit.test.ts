import { expect, it, vi } from "vitest";

vi.mock("@/lib/clients/VTOPClient", () => ({
  default: () => ({
    post: async () => ({ status: 200, headers: {} }),
    get: async () => ({ data: "Invalid Username/Password" }),
  }),
}));
vi.mock("../login/captcha", () => ({ getCaptcha: async () => ({ captchaBase64: "x", cookies: [], csrf: "x" }) }));
vi.mock("../login/solveCaptcha", () => ({ solveCaptcha: async () => "ABC234" }));
vi.mock("@/lib/syncClubs", () => ({ syncClubsBackground: async () => {} }));
import { POST } from "./route";

const login = async (ip: string, username: string) =>
  (
    await POST(
      new Request("https://api.amazecc.com/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": ip },
        body: JSON.stringify({ username, password: "x" }),
      })
    )
  ).status;

it("limits each student without blocking others on the same network", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  for (let i = 0; i < 5; i++) expect(await login("10.0.0.1", "student1")).toBe(401);
  expect(await login("10.0.0.1", " STUDENT1 ")).toBe(429);
  expect(await login("10.0.0.1", "student2")).toBe(401);
});

it("still limits one network trying many accounts", async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const results = [];
  for (let i = 0; i < 61; i++) results.push(await login("10.0.0.2", `s${i}`));
  expect(results.slice(0, 60).every((s) => s === 401)).toBe(true);
  expect(results[60]).toBe(429);
});
