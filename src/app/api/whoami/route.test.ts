import { beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/lib/clients/VTOPClient", () => ({ default: () => ({ post }) }));

import { POST } from "./route";

const PAGE = `<table class="customTable"><tr class="tableHeader"><td>Account</td></tr>
<tr class="tableContent"><td>Wi-Fi</td><td>24BCE0001</td><td>default-secret</td><td></td><td></td><td></td></tr></table>`;
const PROFILE = `<div><label for="regno">REGISTER NUMBER:</label><label for="no">24BCE0001</label></div>`;
const ask = async (extra: object) => {
  const req = new Request("http://x/api/whoami", {
    method: "POST",
    body: JSON.stringify({ cookies: "a=b", authorizedID: "24BCE0001", csrf: "c", ...extra }),
  });
  const res = await POST(req);
  return { text: JSON.stringify(await res.json()), pages: post.mock.calls.map((c) => c[0] as string) };
};

beforeEach(() => {
  post.mockReset();
  post.mockImplementation(async (url: string) => ({ status: 200, data: url.includes("Credentials") ? PAGE : url.includes("StudentProfileAllView") ? PROFILE : "" }));
});

describe("whoami credentials page", () => {
  it("is read as usual by default", async () => {
    const { text, pages } = await ask({});
    expect(text).toContain("default-secret");
    expect(pages).toContain("/vtop/proctor/viewStudentCredentials");
  });

  it("is never fetched when the browser reads it itself", async () => {
    const { text, pages } = await ask({ skipCredentials: true });
    expect(text).not.toContain("default-secret");
    expect(text).toContain('"success":true');
    expect(pages).not.toContain("/vtop/proctor/viewStudentCredentials");
    expect(pages).toContain("/vtop/proctor/viewProctorDetails");
  });
});
