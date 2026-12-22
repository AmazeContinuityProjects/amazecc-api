import { createServer, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDbPool, resetDbPool } from "./db";

// AuthenticationOk followed by ReadyForQuery: enough for pg to consider itself connected.
const READY = Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]);

describe("losing the database connection while a client is checked out", () => {
  afterEach(() => {
    resetDbPool();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("logs the error instead of crashing the process, and drops the client", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const sockets: Socket[] = [];
    const server = createServer((socket) => {
      sockets.push(socket);
      socket.on("error", () => {});
      socket.once("data", () => socket.write(READY));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    vi.stubEnv("DATABASE_URL", `postgresql://u:p@localhost:${port}/db`);

    try {
      const pool = getDbPool();
      const client = await pool.connect();
      // Without a listener this 'error' event is thrown, which kills the server.
      const query = client.query("SELECT 1");
      sockets[0].destroy();

      await expect(query).rejects.toThrow(/terminated|ECONNRESET/);
      await vi.waitFor(() => expect(logged).toHaveBeenCalledWith("[db] connection lost:", expect.any(String)));
      client.release();
      expect(pool.totalCount).toBe(0);
    } finally {
      sockets.forEach((s) => s.destroy());
      server.close();
    }
  });
});
