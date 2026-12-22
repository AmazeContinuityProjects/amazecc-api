import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ post: vi.fn(), stats: vi.fn() }));
vi.mock("@/lib/clients/VTOPClient", () => ({ default: () => ({ post: m.post }), getVtopReferer: () => "" }));
vi.mock("@/lib/marksStats", async (original) => ({
  ...(await original<typeof import("@/lib/marksStats")>()),
  statsForClasses: m.stats,
}));

import { POST as allGrades } from "./all-grades/route";
import { POST as curves } from "./services/curves/route";
import { mountRoutes } from "@/hono/routes.generated";
import { Hono } from "hono";

const body = (value: unknown) => new Request("http://localhost/", { method: "POST", body: JSON.stringify(value) });
const creds = { cookies: ["a=1"], authorizedID: "26BCE0000", csrf: "x" };
const row = (n: number) => Array.from({ length: n }, (_, i) => `<td>c${i}</td>`).join("");
const page = `<table class="table-bordered"><tr></tr><tr></tr><tr>${row(11)}</tr><tr align="center"><td>GPA : 9.1</td></tr></table>`;

beforeEach(() => {
  m.post.mockReset();
  m.stats.mockReset();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("all-grades", () => {
  it("returns the history keyed by semester", async () => {
    m.post.mockImplementation(async (_url: string, form: string) => ({ data: form.includes("CH20262701") ? page : "" }));
    const res = await allGrades(body(creds));
    expect(res.status).toBe(200);
    const { grades } = await res.json();
    expect(grades.CH20262701).toMatchObject({ gpa: "9.1", grades: [{ courseCode: "c1", grade: "c10" }] });
    expect(grades.CH20262705).toBeNull();
  });

  it("is an error, not an empty history, when VTOP fails", async () => {
    m.post.mockRejectedValue(new Error("down"));
    expect((await allGrades(body(creds))).status).toBe(502);
  });

  it("accepts a student who has no grades yet", async () => {
    m.post.mockResolvedValue({ data: "" });
    expect((await allGrades(body(creds))).status).toBe(200);
  });

  it("needs VTOP credentials", async () => {
    expect((await allGrades(body({}))).status).toBe(400);
  });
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
    "POST /api/all-grades",
    "POST /api/services/curves",
    "POST /api/services/marks/tokens",
    "GET /api/services/faculty/schools",
    "POST /api/services/faculty/scrape",
  ]) {
    expect(mounted).toContain(route);
  }
});
