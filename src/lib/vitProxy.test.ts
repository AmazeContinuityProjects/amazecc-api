import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A proxy that records CONNECT targets and refuses them, so nothing leaves the machine. */
function refusingProxy() {
  const targets: string[] = [];
  const server = createServer();
  server.on("connect", (req, socket) => {
    targets.push(req.url ?? "");
    socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  });
  return { server, targets };
}

describe("VIT_PROXY_URL", () => {
  const { server, targets } = refusingProxy();

  beforeEach(async () => {
    targets.length = 0;
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    vi.stubEnv("VIT_PROXY_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.resetModules();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await new Promise((resolve) => server.close(resolve));
  });

  it("sends VTOP client requests through the proxy, with no direct fallback", async () => {
    const { default: VTOPClient } = await import("./clients/VTOPClient");
    await expect(VTOPClient().get("/vtop/open/page")).rejects.toThrow();
    expect(targets).toEqual(["vtopcc.vit.ac.in:443"]);
  });

  it("sends vitFetch requests through the proxy, with no direct fallback", async () => {
    const { vitFetch } = await import("./vitFetch");
    await expect(vitFetch("https://eventhubcc.vit.ac.in/EventHub/")).rejects.toThrow();
    expect(targets).toEqual(["eventhubcc.vit.ac.in:443"]);
  });
});
