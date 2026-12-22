import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ stats: vi.fn() }));
vi.mock("@/lib/marksStats", async (original) => ({
  ...(await original<typeof import("@/lib/marksStats")>()),
  statsForClasses: m.stats,
}));

import { POST as curves } from "./services/curves/route";
import { mountRoutes } from "@/hono/routes.generated";
import { Hono } from "hono";

const body = (value: unknown) => new Request("http://localhost/", { method: "POST", body: JSON.stringify(value) });
beforeEach(() => {
  m.stats.mockReset();
});

describe("services/curves", () => {
  const cohort = { count: 3, mean: 70, sd: 5, assessments: { k: { count: 2, mean: 60, sd: 1 } } };

  it("fills classes without data", async () => {
    m.stats.mockResolvedValue({ A: cohort });
    const { stats } = await (await curves(body({ classIds: ["A", "B", "A"] }))).json();
    expect(stats).toEqual({ A: cohort, B: { count: 0, mean: 0, sd: 0, assessments: {} } });
  });

  it("returns one class or assessment, and never a class list", async () => {
    m.stats.mockResolvedValue({ A: cohort });
    const one = await (await curves(body({ classId: "A" }))).json();
    expect(one).toEqual({ success: true, classId: "A", semesterId: null, stats: { count: 3, mean: 70, sd: 5 } });
    const part = await (await curves(body({ classId: "A", scope: "assessment", assessmentKey: "k" }))).json();
    expect(part.stats).toEqual({ count: 2, mean: 60, sd: 1 });
  });

  it.each([[{}], [{ classIds: "A" }], [{ classIds: [] }], [{ classId: "A", scope: "assessment" }]])(
    "rejects %j",
    async (value) => {
      expect((await curves(body(value))).status).toBe(400);
    },
  );
});

it("mounts the ported addresses", () => {
  const app = new Hono();
  mountRoutes(app);
  const mounted = new Set(app.routes.map((r) => `${r.method} ${r.path}`));
  for (const route of [
    "POST /api/services/curves",
    "POST /api/services/marks/tokens",
    "GET /api/services/faculty/schools",
    "POST /api/services/faculty/scrape",
  ]) {
    expect(mounted).toContain(route);
  }
});
