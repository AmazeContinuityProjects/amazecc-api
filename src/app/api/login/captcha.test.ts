import { beforeEach, describe, expect, it, vi } from "vitest";

const vtop = vi.hoisted(() => ({ calls: [] as string[], pages: [] as string[] }));
const page = () => vtop.pages.shift() ?? "";
vi.mock("@/lib/clients/VTOPClient", () => ({
  default: () => ({
    get: async (url: string) => {
      vtop.calls.push(`GET ${url}`);
      if (url.endsWith("/setup")) {
        return { headers: { "set-cookie": ["A=1"] }, data: '<form id="stdForm"><input name="_csrf" value="t"></form>' };
      }
      return { headers: {}, data: page() };
    },
    post: async (url: string) => {
      vtop.calls.push(`POST ${url}`);
      return { headers: {}, data: page() };
    },
  }),
}));
import { getCaptcha, nextCaptcha } from "./captcha";

const RECAPTCHA = '<input id="gResponse">';
const TEXT = '<div id="captchaBlock"><img src="data:image/jpeg;base64,AAAA"></div>';
const result = { captchaBase64: "data:image/jpeg;base64,AAAA", cookies: ["A=1"], csrf: "t" };

describe("VTOP captcha", () => {
  beforeEach(() => {
    vtop.calls = [];
  });

  it("uses the captcha on the page VTOP already sent", async () => {
    vtop.pages = [TEXT];
    expect(await getCaptcha()).toEqual(result);
    expect(vtop.calls).toEqual(["GET /vtop/prelogin/setup", "POST /vtop/prelogin/setup"]);
  });

  it("reloads the login page after a reCAPTCHA instead of starting over", async () => {
    vtop.pages = [RECAPTCHA, RECAPTCHA, TEXT];
    expect(await getCaptcha()).toEqual(result);
    expect(vtop.calls.slice(2)).toEqual(["GET /vtop/login", "GET /vtop/login"]);
  });

  it("starts a new session when one only ever shows reCAPTCHA", async () => {
    vtop.pages = [...Array<string>(8).fill(RECAPTCHA), TEXT];
    expect(await getCaptcha()).toEqual(result);
    expect(vtop.calls.filter((call) => call === "GET /vtop/prelogin/setup")).toHaveLength(2);
  });

  it("takes the next captcha from the error page", async () => {
    vtop.pages = [];
    expect(await nextCaptcha({ cookies: ["A=1"], csrf: "t" }, TEXT)).toEqual(result);
    expect(vtop.calls).toEqual([]);
  });
});
