import { inspect } from "node:util";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import axios from "axios";
import { describe, expect, it } from "vitest";
import "./redactAxiosErrors";

async function failedRequest(): Promise<unknown> {
  const server = createServer((_req, res) => {
    res.writeHead(404, { "Set-Cookie": "JSESSIONID=secret-response" });
    res.end("secret-page");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await axios.post(`http://127.0.0.1:${port}/vtop/page?_csrf=secret-query`, "authorizedID=secret-body", {
      headers: { Cookie: "JSESSIONID=secret-cookie" },
    });
    throw new Error("expected the request to fail");
  } catch (err) {
    return err;
  } finally {
    server.close();
  }
}

describe("AxiosError log output", () => {
  it("keeps the useful parts and drops credentials, even when nested", async () => {
    const err = await failedRequest();
    for (const logged of [
      inspect(err),
      inspect({ err }, { depth: 10 }),
      inspect(new Error("outer", { cause: err }), { depth: 10 }),
    ]) {
      expect(logged).toContain("status 404");
      expect(logged).toContain("/vtop/page");
      expect(logged).not.toMatch(/secret|cookie/i);
    }
  });
});
