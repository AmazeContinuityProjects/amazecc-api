import { describe, expect, it, vi } from "vitest";
import { LaneBusyError } from "@/lib/lanes";
import type { HttpClient } from "@/lib/clients/httpClient";
import { fetchAllGradesHistory, parseKnownGrades } from "./fetchAllGradesHistory";

const history = (error: Error) =>
  fetchAllGradesHistory({
    cookieHeader: "x",
    authorizedID: "25XXX0001",
    csrf: "x",
    client: { post: vi.fn().mockRejectedValue(error) } as unknown as HttpClient,
  });

it("fails when the server is too busy, so no semester goes missing silently", async () => {
  await expect(history(new LaneBusyError())).rejects.toBeInstanceOf(LaneBusyError);
});

it("still leaves out a semester VTOP could not return", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(Object.values(await history(new Error("no such semester"))).every((s) => s === null)).toBe(true);
});

describe("known grades", () => {
  const row = (id: string, total: string, grade: string) =>
    `<tr>${"<td>x</td>".repeat(9)}<td>${total}</td><td>${grade}</td><td><button onclick="javascript:getGradeViewDetails('${id}');"></button></td></tr>`;
  const page = `<table class="table-bordered"><tr></tr><tr></tr>${row("C1", "91", "S")}${row("C2", "80", "A")}</table>`;

  async function fetchWith(known: unknown) {
    const detailed: string[] = [];
    const client = {
      post: async (url: string, body: string) => {
        const form = new URLSearchParams(body);
        if (url.endsWith("getGradeViewDetails")) {
          detailed.push(form.get("courseId")!);
          return { data: "" };
        }
        return { data: form.get("semesterSubId") === "CH20252601" ? page : "" };
      },
    } as unknown as HttpClient;
    const history = await fetchAllGradesHistory({
      cookieHeader: "x",
      authorizedID: "25XXX0001",
      csrf: "x",
      client,
      known: parseKnownGrades(known),
    });
    return { detailed: detailed.sort(), grades: history.CH20252601!.grades };
  }

  it("fetches details only for courses whose grade or total changed", async () => {
    const { detailed, grades } = await fetchWith({ CH20252601: { C1: "S|91", C2: "B|74" } });
    expect(detailed).toEqual(["C2"]);
    expect(grades.map((g) => g.unchanged)).toEqual([true, undefined]);
  });

  it("notices a corrected total even when the grade stays the same", async () => {
    expect((await fetchWith({ CH20252601: { C1: "S|90", C2: "A|80" } })).detailed).toEqual(["C1"]);
  });

  it.each([undefined, null, "x", [], { CH20252601: null }, { CH20252601: { C1: 5 } }, { CH20242501: { C1: "S|91", C2: "A|80" } }])(
    "fetches everything when nothing usable is known: %j",
    async (known) => {
      expect((await fetchWith(known)).detailed).toEqual(["C1", "C2"]);
    }
  );
});
