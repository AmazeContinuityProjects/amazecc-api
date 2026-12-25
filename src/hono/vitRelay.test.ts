import { createServer, type Server } from "node:http";
import net, { type AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { attachVitRelay, RELAY_HOSTS } from "./vitRelay";

const HELLO = Buffer.from([0x16, 0x03, 0x01, 0x00, 0x05, 1, 2, 3, 4, 5]);
const VTOP = "/api/relay/vtopcc.vit.ac.in:443";

let vit: net.Server;
let api: Server;
let received: Buffer[];
let asked: string[];
let vitSockets: net.Socket[];
let ipCount = 0;
let ip: string;

const listen = (s: net.Server) => new Promise<number>((r) => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));

async function start() {
  const vitPort = await listen(vit);
  attachVitRelay(api, (host, port) => {
    asked.push(`${host}:${port}`);
    return net.connect(vitPort, "127.0.0.1");
  });
  return listen(api);
}

const open = (port: number, path = VTOP) =>
  new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers: { "x-forwarded-for": ip } });
    ws.once("open", () => resolve(ws));
    ws.once("unexpected-response", (_q, res) => reject(new Error(String(res.statusCode))));
    ws.once("error", reject);
  });
const closed = (ws: WebSocket) => new Promise<void>((r) => ws.once("close", () => r()));

beforeEach(() => {
  vi.stubEnv("VIT_RELAY", "1");
  ip = `10.0.0.${++ipCount}`;
  received = [];
  asked = [];
  vitSockets = [];
  api = createServer((_q, s) => s.end("ok"));
  vit = net.createServer((s) => {
    vitSockets.push(s);
    s.on("error", () => {});
    s.on("data", (d) => {
      received.push(d);
      s.write(Buffer.concat([Buffer.from("reply:"), d]));
    });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vitSockets.forEach((s) => s.destroy());
  api.closeAllConnections();
  api.close();
  vit.close();
});

describe("VIT relay", () => {
  it("passes sealed bytes both ways, unchanged", async () => {
    const ws = await open(await start());
    const reply = new Promise<Buffer>((r) => ws.once("message", (d) => r(d as Buffer)));
    ws.send(HELLO);
    expect(await reply).toEqual(Buffer.concat([Buffer.from("reply:"), HELLO]));
    expect(asked).toEqual(["vtopcc.vit.ac.in:443"]);
    ws.close();
  });

  it("refuses readable data, so a password can't pass through unsealed", async () => {
    const ws = await open(await start());
    const end = closed(ws);
    ws.send("POST /vtop/login HTTP/1.1\r\n\r\npassword=hunter2");
    await end;
    expect(received).toEqual([]);
  });

  it.each(["example.com:443", "vtopcc.vit.ac.in:80", "vtopcc.vit.ac.in:443/x", "127.0.0.1:5432", ""])(
    "won't connect to %j",
    async (site) => {
      const port = await start();
      await expect(open(port, `/api/relay/${site}`)).rejects.toThrow("404");
      expect(asked).toEqual([]);
    },
  );

  it("closes the browser's side when VIT hangs up, and VIT's when the browser leaves", async () => {
    const port = await start();
    const first = await open(port);
    first.send(HELLO);
    await vi.waitFor(() => expect(vitSockets).toHaveLength(1));
    const end = closed(first);
    vitSockets[0].end();
    await end;

    const second = await open(port);
    second.send(HELLO);
    await vi.waitFor(() => expect(received).toHaveLength(2));
    second.terminate();
    await vi.waitFor(() => expect(vitSockets[1].destroyed).toBe(true));
  });

  it("limits how many are open at once, and frees places again", async () => {
    vi.stubEnv("VIT_RELAY_MAX", "1");
    const port = await start();
    const first = await open(port);
    await expect(open(port)).rejects.toThrow("503");
    first.close();
    await vi.waitFor(async () => (await open(port)).close());
  });

  it("limits how often one network can connect", async () => {
    const port = await start();
    for (let i = 0; i < 60; i++) (await open(port)).terminate();
    await expect(open(port)).rejects.toThrow("429");
  });

  it("is off unless the server turns it on", async () => {
    vi.stubEnv("VIT_RELAY", "");
    const port = await start();
    await expect(open(port)).rejects.toThrow();
    expect(asked).toEqual([]);
  });

  it("only lists VIT sites, on the encrypted port", () => {
    for (const site of RELAY_HOSTS) expect(site).toMatch(/^[a-z]+\.vit\.ac\.in:443$/);
  });
});
