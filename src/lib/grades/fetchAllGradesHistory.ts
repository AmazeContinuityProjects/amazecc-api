import VTOPClient from "@/lib/clients/VTOPClient";
import { collapse, loadHtml, select, text } from "@/lib/html/parsec";
import { URLSearchParams } from "url";
import type { HttpClient } from "@/lib/clients/httpClient";
import { parseGradeHistoryHtml } from "@/lib/grades/parseGradeHistory";
import { LaneBusyError } from "@/lib/lanes";
import { GradeItem, GradeResultsMap, GradeBreakdown } from "@/types/data/allgrades";

async function batchAll<T, R>(items: T[], fn: (item: T) => Promise<R>, concurrency: number): Promise<R[]> {
  const results: R[] = [];
  let index = 0;
  async function worker() {
    while (index < items.length) {
      const i = index++;
      results[i] = await fn(items[i]);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * Courses the app already holds mark details for: semester -> course ID ->
 * `grade|grandTotal`. Details are fetched again only when that value changed,
 * so a returning student costs one request per semester, not one per course.
 */
export type KnownGrades = Record<string, Record<string, string>>;

/** Keep only well-formed entries of a client-supplied value. */
export function parseKnownGrades(value: unknown): KnownGrades {
  const known: KnownGrades = Object.create(null);
  if (!value || typeof value !== "object") return known;
  for (const [semId, courses] of Object.entries(value)) {
    if (!courses || typeof courses !== "object") continue;
    const entries = Object.entries(courses).filter((e): e is [string, string] => typeof e[1] === "string");
    known[semId] = Object.assign(Object.create(null), Object.fromEntries(entries));
  }
  return known;
}

export async function fetchAllGradesHistory(args: {
  cookieHeader: string;
  authorizedID: string;
  csrf: string;
  client?: HttpClient;
  known?: KnownGrades;
}): Promise<GradeResultsMap> {
  const { cookieHeader, authorizedID, csrf } = args;
  const client = args.client ?? VTOPClient();

  let startYear = 2024;
  if (typeof authorizedID === "string") {
    startYear = parseInt(authorizedID.slice(0, 2), 10) + 2000;
  }

  const currentYear = new Date().getFullYear();
  const semesters: string[] = [];

  for (let year = startYear; year <= currentYear; year++) {
    const next = (year + 1).toString().slice(-2);
    semesters.push(`CH${year}${next}01`);
    semesters.push(`CH${year}${next}07`);
    semesters.push(`CH${year}${next}05`);
  }

  async function fetchGradeDetail(grade: GradeItem, semId: string): Promise<GradeItem> {
    if (!grade.courseId) {
      grade.details = null;
      return grade;
    }

    if (args.known?.[semId]?.[grade.courseId] === `${grade.grade}|${grade.grandTotal}`) {
      grade.unchanged = true;
      return grade;
    }

    try {
      const form = new URLSearchParams({
        authorizedID,
        semesterSubId: semId,
        courseId: grade.courseId,
        _csrf: csrf,
        x: new Date().toUTCString(),
      }).toString();

      const detailRes = await client.post(
        "/vtop/examinations/examGradeView/getGradeViewDetails",
        form,
        {
          headers: {
            Cookie: cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: "https://vtopcc.vit.ac.in/vtop/examinations/examGradeView/StudentGradeView",
          },
        }
      );

      const doc = loadHtml(detailRes.data);
      const stripedTables = select(doc, "table.table-striped");

      const rangeTable = stripedTables.find((el) => text(el).includes("Range of Grades"));

      if (rangeTable) {
        const rangeRows = select(rangeTable, "tr");
        const rangeRow = rangeRows[2];
        const cells = rangeRow ? select(rangeRow, "td span") : [];

        if (cells.length >= 7) {
          grade.range = {
            S: text(cells[0]),
            A: text(cells[2]),
            B: text(cells[3]),
            C: text(cells[4]),
            D: text(cells[5]),
            E: text(cells[6]),
            F: text(cells[7]),
          };
        }
      }

      const detailTables = stripedTables.filter((el) => text(el).includes("Mark Title"));

      const breakdown: (GradeBreakdown & { type: string })[] = [];

      detailTables.forEach((tableEl, tIndex) => {
        const type = tIndex === 0 ? "Theory" : tIndex === 1 ? "Lab" : `Component ${tIndex + 1}`;

        const rows = select(tableEl, "tr").slice(2, -1);
        for (const row of rows) {
          const tds = select(row, "td, output");
          if (tds.length < 7) continue;

          const clean = (i: number) => collapse(tds[i]);

          breakdown.push({
            slNo: clean(0),
            component: clean(2),
            maxMark: clean(4),
            weightagePercent: clean(6),
            status: clean(8),
            scoredMark: clean(10),
            weightageMark: clean(12),
            type,
          });
        }
      });

      grade.details = (breakdown.length ? breakdown : null) as unknown as GradeBreakdown[] | null;
    } catch (err: unknown) {
      if (err instanceof LaneBusyError) throw err;
      grade.details = null;
    }

    return grade;
  }

  async function fetchSemester(semId: string) {
    try {
      const form = new URLSearchParams({
        authorizedID,
        semesterSubId: semId,
        _csrf: csrf,
        x: Date.now().toString(),
      }).toString();

      const resGrades = await client.post(
        "/vtop/examinations/examGradeView/doStudentGradeView",
        form,
        {
          headers: {
            Cookie: cookieHeader,
            "Content-Type": "application/x-www-form-urlencoded",
            Referer: "https://vtopcc.vit.ac.in/vtop/examinations/examGradeView/StudentGradeView",
          },
        }
      );

      const parsed = parseGradeHistoryHtml(resGrades.data);
      if (!parsed) return null;

      const detailed = await batchAll(parsed.grades, (g) => fetchGradeDetail(g, semId), 3);

      return { gpa: parsed.gpa, grades: detailed };
    } catch (err) {
      // Too busy is not "no grades": fail so the app keeps what it already has.
      if (err instanceof LaneBusyError) throw err;
      console.warn(`Error fetching semester ${semId}:`, err);
      return null;
    }
  }

  const resultsArray = await batchAll(semesters, fetchSemester, 3);

  const output: GradeResultsMap = {};
  semesters.forEach((semId, i) => {
    output[semId] = resultsArray[i] ?? null;
  });

  return output;
}
