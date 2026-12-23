import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyAmazeSession } from "./amazeId";

const user = { id: "u1", email: "s@example.com", name: "S", role: "admin", permissions: "qbank,nope", vtopRegNo: "25BCE0001" };
const fetchMock = vi.fn();
const request = (headers: Record<string, string>, url = "http://api.amazecc.com/api/cabshare/trips?hub_id=1") =>
  new Request(url, { headers });
const dpop = { authorization: "DPoP tok", dpop: "proof" };

describe("verifyAmazeSession", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset().mockImplementation(async () => Response.json({ active: true, user }));
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("checks a DPoP token against the public https address", async () => {
    expect(await verifyAmazeSession(request(dpop))).toEqual({ ...user, permissions: ["qbank"] });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://auth.amazecc.com/api/auth/token/verify");
    expect(JSON.parse(init.body)).toEqual({
      token: "tok",
      proof: "proof",
      method: "GET",
      url: "https://api.amazecc.com/api/cabshare/trips",
    });
  });

  it("spends a proof once per request", async () => {
    const req = request(dpop);
    await Promise.all([verifyAmazeSession(req), verifyAmazeSession(req)]);
    await verifyAmazeSession(req);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a Host that is not ours, and a token without a proof", async () => {
    expect(await verifyAmazeSession(request(dpop, "https://evil.example/api/cabshare/trips"))).toBeNull();
    expect(await verifyAmazeSession(request({ ...dpop, host: "evil.example" }))).toBeNull();
    expect(await verifyAmazeSession(request({ authorization: "DPoP tok" }))).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails closed on inactive tokens, errors and outages", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ active: false }));
    expect(await verifyAmazeSession(request(dpop))).toBeNull();
    fetchMock.mockResolvedValueOnce(Response.json({ active: true, user }, { status: 500 }));
    expect(await verifyAmazeSession(request(dpop))).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error("down"));
    expect(await verifyAmazeSession(request(dpop))).toBeNull();
  });

  it("still resolves Bearer sessions through get-session", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "");
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/oauth2/userinfo")
        ? Response.json(null, { status: 401 })
        : Response.json({ session: { expiresAt: "2999-01-01" }, user })
    );
    expect(await verifyAmazeSession(request({ authorization: "Bearer sess" }))).toMatchObject({ id: "u1" });
    expect(fetchMock.mock.calls.at(-1)![0]).toBe("https://auth.amazecc.com/api/auth/get-session");
  });

  it("resolves an opaque OAuth access token through userinfo", async () => {
    // This host has no AUTH_DB, so the admin dashboard's Bearer token can only
    // be checked by asking the auth origin (OIDC userinfo).
    fetchMock.mockImplementation(async (url: string) =>
      url.endsWith("/oauth2/userinfo")
        ? Response.json({ sub: "u1", email: "s@example.com", name: "S", role: "admin", permissions: "qbank" })
        : Response.json({ session: null, user: null })
    );
    expect(await verifyAmazeSession(request({ authorization: "Bearer opaque-token" }))).toEqual({
      id: "u1",
      email: "s@example.com",
      name: "S",
      role: "admin",
      permissions: ["qbank"],
      vtopRegNo: null,
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://auth.amazecc.com/api/auth/oauth2/userinfo");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer opaque-token");
  });

  it("fails closed when userinfo rejects the token", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "invalid_token" }, { status: 401 }));
    expect(await verifyAmazeSession(request({ authorization: "Bearer revoked" }))).toBeNull();
  });
});
