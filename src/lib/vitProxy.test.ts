import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createProxy } from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const listen = (s: net.Server) =>
  new Promise<number>((resolve) => s.listen(0, "127.0.0.1", () => resolve((s.address() as AddressInfo).port)));

describe("VIT proxy with direct fallback", () => {
  let cert: Buffer;
  let origin: https.Server;
  let originPort: number;
  let hits: string[];
  let mode: "ok" | "refuse" | "close" | "dead-tunnel";
  let connects: number;

  const proxy = createProxy();
  proxy.on("connect", (req, socket) => {
    connects++;
    socket.on("error", () => {});
    if (mode === "refuse") return void socket.end("HTTP/1.1 503 Unavailable\r\n\r\n");
    if (mode === "close") return void socket.destroy();
    socket.write("HTTP/1.1 200 OK\r\n\r\n");
    if (mode === "dead-tunnel") return void socket.end();
    const [host, port] = (req.url ?? "").split(":");
    const upstream = net.connect(Number(port), host);
    upstream.on("error", () => socket.destroy());
    upstream.pipe(socket).pipe(upstream);
  });
  let proxyUrl: string;

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), "vit-proxy-"));
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
      "-addext", "subjectAltName=DNS:localhost", "-keyout", join(dir, "k"), "-out", join(dir, "c")], { stdio: "ignore" });
    cert = readFileSync(join(dir, "c"));
    origin = https.createServer({ cert, key: readFileSync(join(dir, "k")) }, (req, res) => {
      hits.push(req.method ?? "");
      res.end("hello");
    });
    rmSync(dir, { recursive: true });
    originPort = await listen(origin);
    proxyUrl = `http://127.0.0.1:${await listen(proxy)}`;
  });
  afterAll(() => {
    origin.close();
    proxy.close();
  });
  beforeEach(() => {
    hits = [];
    connects = 0;
    mode = "ok";
    vi.resetModules();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function client() {
    const { VitProxyAgent } = await import("./vitConnect");
    const agent = new VitProxyAgent(proxyUrl, { keepAlive: true, ca: cert });
    return () =>
      new Promise<string>((resolve, reject) => {
        const req = https.request({ host: "localhost", port: originPort, method: "POST", agent }, (res) => {
          let body = "";
          res.on("data", (c) => (body += c)).on("end", () => resolve(body));
        });
        req.on("error", reject);
        req.end("form");
      });
  }

  it("uses the proxy and reuses its connection", async () => {
    const post = await client();
    expect(await post()).toBe("hello");
    await new Promise((r) => setImmediate(r));
    expect(await post()).toBe("hello");
    expect(connects).toBe(1);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it.each(["refuse", "close", "dead-tunnel"] as const)("goes direct once when the proxy fails: %s", async (failure) => {
    mode = failure;
    const post = await client();
    expect(await post()).toBe("hello");
    expect(hits).toEqual(["POST"]);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it("skips a failed proxy for 30s, then returns to it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    mode = "refuse";
    const post = await client();
    await post();
    mode = "ok";
    await post();
    expect(connects).toBe(1);
    vi.setSystemTime(Date.now() + 31_000);
    await post();
    expect(connects).toBe(2);
    expect(console.log).toHaveBeenCalledWith("[vit] proxy is back; using it again");
  });

  it("still rejects an untrusted certificate", async () => {
    const { VitProxyAgent } = await import("./vitConnect");
    const agent = new VitProxyAgent(proxyUrl, {});
    await expect(
      new Promise((resolve, reject) => https.get({ host: "localhost", port: originPort, agent }, resolve).on("error", reject)),
    ).rejects.toThrow(/self-signed/);
    expect(hits).toEqual([]);
  });

  it("routes both VIT clients through the proxy", async () => {
    vi.stubEnv("VIT_PROXY_URL", proxyUrl);
    const targets: string[] = [];
    const { VitProxyAgent } = await import("./vitConnect");
    const { default: VTOPClient } = await import("./clients/VTOPClient");
    expect(VTOPClient().defaults.httpsAgent).toBeInstanceOf(VitProxyAgent);
    vi.doMock("./vitConnect", async (original) => ({
      ...(await original<typeof import("./vitConnect")>()),
      connectVit: async (_url: string, o: { host?: string }) => {
        targets.push(o.host ?? "");
        throw new Error("stop");
      },
    }));
    vi.resetModules();
    const { vitFetch } = await import("./vitFetch");
    await expect(vitFetch("https://eventhubcc.vit.ac.in/")).rejects.toThrow();
    expect(targets).toEqual(["eventhubcc.vit.ac.in"]);
    vi.doUnmock("./vitConnect");
  });
});
