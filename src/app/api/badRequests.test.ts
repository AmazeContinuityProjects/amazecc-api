import { describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ getDbPool: () => ({ query }) }));

import { POST as calendar } from "./calendar/route";
import { POST as grades } from "./grades/route";
import { POST as hostel } from "./hostel/route";
import { GET as downloadPaper } from "./qbank/papers/download/[paperId]/route";

// A 5xx makes the app retry on another host, so caller mistakes must be 4xx.
describe("caller mistakes are not server errors", () => {
  it.each([
    ["calendar", calendar],
    ["grades", grades],
    ["hostel", hostel],
  ])("%s returns 400 without VTOP credentials", async (_name, post) => {
    for (const body of [undefined, "{}"]) {
      const res = await post(new Request("http://localhost/", { method: "POST", body }));
      expect(res.status).toBe(400);
    }
  });

  it("returns 404 for a paper id that is not a UUID, without querying", async () => {
    const res = await downloadPaper(new Request("http://localhost/"), { params: Promise.resolve({ paperId: "x" }) });
    expect(res.status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });
});
