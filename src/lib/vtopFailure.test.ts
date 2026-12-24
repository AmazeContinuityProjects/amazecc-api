import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/clients/httpClient";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/clients/VTOPClient", () => ({ default: () => ({ post }), getVtopReferer: () => "" }));
import { POST as finance } from "@/app/api/finance/route";
import { POST as transport } from "@/app/api/transport/route";

const creds = { cookies: "a=b", authorizedID: "25BCE0001", csrf: "x" };
const call = async (route: (req: Request) => Promise<Response>, body = {}) => {
  const res = await route(new Request("https://x/api", { method: "POST", body: JSON.stringify({ ...creds, ...body }) }));
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};
const refused = (status: number) =>
  new HttpError(`Request failed with status code ${status}`, { response: { status } as never });
const RAW = /status code|getaddrinfo|ECONN|undefined|vtopcc/i;

const BUS = `<input id="busRouteId" value="13"><table class="table">
  <tr><td>Route Selected</td><td>Tambaram</td></tr><tr><td>Payment Status</td><td>Paid</td></tr></table>`;
const NO_DUES = `<font color="green">There is no payment dues!</font>`;
const LOGIN = `<form id="vtopLoginForm"><input name="captchaStr"></form>`;

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("transport", () => {
  it("still reads a registration, and a page without one", async () => {
    post.mockResolvedValue({ data: BUS });
    expect(await call(transport)).toMatchObject({ status: 200, body: { hasRegistration: true, routeSelected: "Tambaram" } });
    post.mockResolvedValue({ data: "<div>Not registered</div>" });
    expect(await call(transport)).toMatchObject({ status: 200, body: { success: true, hasRegistration: false } });
  });

  it.each([
    ["no answer", new HttpError("getaddrinfo ENOTFOUND vtopcc.vit.ac.in", { code: "ENOTFOUND" }), 502, "vtop_unavailable"],
    ["a VTOP error", refused(500), 502, "vtop_unavailable"],
    ["an ended session", refused(404), 401, "vtop_session_expired"],
  ])("never calls %s 'not registered'", async (_name, err, status, code) => {
    post.mockRejectedValue(err);
    const got = await call(transport);
    expect(got).toMatchObject({ status, body: { success: false, code } });
    expect(got.body).not.toHaveProperty("hasRegistration");
    expect(got.body.error).not.toMatch(RAW);
  });

  it.each([["", 502], [LOGIN, 401]])("does not read %j as 'not registered'", async (data, status) => {
    post.mockResolvedValue({ data });
    const got = await call(transport);
    expect(got.status).toBe(status);
    expect(got.body).not.toHaveProperty("hasRegistration");
  });
});

describe("finance", () => {
  it("explains one failed section and keeps the others", async () => {
    post.mockImplementation(async (url: string) => {
      if (url.includes("Wallet")) throw refused(404);
      return { data: NO_DUES };
    });
    const { status, body } = await call(finance);
    expect(status).toBe(200);
    expect(body).toMatchObject({ success: false, dues: { hasDues: false }, code: "vtop_page_unavailable" });
    expect(Object.keys(body.errors)).toEqual(["wallet"]);
    expect(body.errors.wallet).not.toMatch(RAW);
  });

  it("asks for a new sign-in when VTOP refuses every page", async () => {
    post.mockRejectedValue(refused(404));
    const { body } = await call(finance);
    expect(body).toMatchObject({ success: false, code: "vtop_session_expired" });
    expect(body.errors.dues).toMatch(/sign in again/i);
  });

  it("does not call an unknown page 'no dues'", async () => {
    post.mockResolvedValue({ data: "<h1>Something else</h1>" });
    const { body } = await call(finance, { section: "dues" });
    expect(body.success).toBe(false);
    expect(body).not.toHaveProperty("dues");
  });

  it("says when a receipt could not be opened", async () => {
    post.mockRejectedValue(new HttpError("socket hang up", { code: "ECONNRESET" }));
    expect(await call(finance, { section: "receipt", applNo: "1" })).toMatchObject({
      status: 200,
      body: { success: false, code: "vtop_unavailable", tables: [] },
    });
  });
});
