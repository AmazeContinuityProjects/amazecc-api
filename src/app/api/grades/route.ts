import { NextResponse } from "@/hono/next-compat";
import VTOPClient from "@/lib/clients/VTOPClient";
import { loadHtml, select, selectFirst, text } from "@/lib/html/parsec";
import { URLSearchParams } from "url";
import { CGPA, CurriculumItem } from "@/types/data/grades";
import { fetchAllGradesHistory, parseKnownGrades } from "@/lib/grades/fetchAllGradesHistory";
import type { GradeResultsMap } from "@/types/data/allgrades";

type EffectiveCourse = {
  courseCode: string;
  courseTitle: string;
  courseType: string;
  creditsEarned: string;
  grade: string;
  examMonth?: string;
  resultDeclared?: string;
  distributionType?: string;
};

function normalizeKey(s: unknown): string {
  return String(s ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function mergeEffectiveIntoSemesters(semesters: GradeResultsMap, effective: EffectiveCourse[]) {
  const remaining = [...effective];
  for (const semId of Object.keys(semesters || {})) {
    const sem = semesters[semId];
    if (!sem || !Array.isArray(sem.grades)) continue;
    for (const course of sem.grades as any[]) {
      const code = String(course.courseCode || "").trim().toUpperCase();
      let idx = -1;
      if (code) idx = remaining.findIndex((e) => e.courseCode.toUpperCase() === code);
      if (idx === -1) {
        const titleKey = normalizeKey(course.courseTitle);
        idx = remaining.findIndex((e) => normalizeKey(e.courseTitle) === titleKey && String(e.grade).toUpperCase() === String(course.grade).toUpperCase());
      }
      if (idx === -1) continue;
      const eff = remaining.splice(idx, 1)[0];
      // Flatten effective-only fields onto the course (no duplicate code/title/grade)
      if (eff.distributionType) course.distributionType = eff.distributionType;
      if (eff.creditsEarned) course.creditsEarned = eff.creditsEarned;
      if (eff.examMonth) course.examMonth = eff.examMonth;
      if (eff.resultDeclared) course.resultDeclared = eff.resultDeclared;
      if (eff.courseType) course.effectiveCourseType = eff.courseType; // short code like ETL/OC/TH
    }
  }
  // attach any unmatched effective courses under a synthetic bucket to avoid losing data
  if (remaining.length) {
    (semesters as any).__unmapped_effective__ = {
      gpa: null,
      grades: remaining.map((eff) => ({
        courseCode: eff.courseCode,
        courseTitle: eff.courseTitle,
        courseType: eff.courseType,
        grandTotal: "",
        grade: eff.grade,
        courseId: null,
        distributionType: eff.distributionType || "",
        creditsEarned: eff.creditsEarned || "",
        examMonth: eff.examMonth || "",
        resultDeclared: eff.resultDeclared || "",
        effectiveCourseType: eff.courseType || "",
      })),
    };
  }
}

/**
 * Unified grades endpoint.
 *
 * Single shape: overall summary (cgpa, curriculum) + semester-wise courses with
 * effective grade info merged into each course. Feedback is served by /api/ffcs.
 */
export async function POST(req: Request) {
  try {
    const { cookies, authorizedID, csrf, known } = await req.json().catch(() => ({}));

    const cookieHeader = Array.isArray(cookies) ? cookies.join("; ") : cookies;

    if (!csrf || !authorizedID) {
      return NextResponse.json({ success: false, error: "Missing csrf or authorizedID" }, { status: 400 });
    }

    const client = VTOPClient();

    // The history walk is many VTOP calls and does not depend on this page,
    // so overlap it with the grade-history request below.
    const historyPromise = fetchAllGradesHistory({
      cookieHeader,
      authorizedID: String(authorizedID),
      csrf: String(csrf),
      client,
      known: parseKnownGrades(known),
    });
    // Keep an early failure from becoming an unhandled rejection.
    historyPromise.catch(() => {});

    const gradeRes = await client.post(
      "/vtop/examinations/examGradeView/StudentGradeHistory",
      new URLSearchParams({
        verifyMenu: "true",
        authorizedID,
        _csrf: csrf,
        nocache: Date.now().toString(),
      }).toString(),
      {
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
        },
      }
    );

    const doc = loadHtml(gradeRes.data);
    const effectiveCourses: EffectiveCourse[] = [];

    const CREDITS_NUMERIC = /^\d+(?:\.\d+)?$/;
    const GRADE_LETTER = /^[SABCDEF]$/i;

    const fixedTables = select(doc, "#fixedTableContainer table");
    const effectiveTable = fixedTables[1];
    if (effectiveTable) {
      for (const el of select(effectiveTable, "tr.tableContent")) {
        const tds = select(el, "td");
        const credits = text(tds[4]);
        const grade = text(tds[5]);
        if (!CREDITS_NUMERIC.test(credits) || !GRADE_LETTER.test(grade)) continue;

        effectiveCourses.push({
          courseCode: text(tds[1]),
          courseTitle: text(tds[2]),
          courseType: text(tds[3]),
          creditsEarned: credits,
          grade,
          examMonth: text(tds[6]),
          resultDeclared: text(tds[7]),
          distributionType: text(tds[8]),
        });
      }
    }

    const curriculum: CurriculumItem[] = [];

    const curriculumTable5 = fixedTables[5];
    if (curriculumTable5) {
      for (const el of select(curriculumTable5, "tr.tableContent")) {
        const tds = select(el, "td");
        curriculum.push({
          basketTitle: text(tds[0]),
          creditsRequired: text(tds[1]),
          creditsEarned: text(tds[2]),
        });
      }
    }

    const curriculumTable6 = fixedTables[6];
    if (curriculumTable6) {
      for (const el of select(curriculumTable6, "tr.tableContent")) {
        const tds = select(el, "td");
        curriculum.push({
          basketTitle: text(tds[0]),
          creditsRequired: text(tds[2]),
          creditsEarned: text(tds[3]),
        });
      }
    }

    const cgpa: CGPA = {};
    const cgpaRow = selectFirst(doc, "table.table.table-hover.table-bordered tbody tr");

    if (cgpaRow) {
      const tds = select(cgpaRow, "td");
      const cell = (i: number) => text(tds[i]);

      const creditsRegistered = cell(0);
      const creditsEarned = cell(1);
      const published = cell(2);

      if (CREDITS_NUMERIC.test(creditsRegistered)) cgpa.creditsRegistered = creditsRegistered;
      if (CREDITS_NUMERIC.test(creditsEarned)) cgpa.creditsEarned = creditsEarned;
      if (CREDITS_NUMERIC.test(published)) cgpa.cgpa = published;

      cgpa.grades = {
        S: parseInt(cell(3)),
        A: parseInt(cell(4)),
        B: parseInt(cell(5)),
        C: parseInt(cell(6)),
        D: parseInt(cell(7)),
        E: parseInt(cell(8)),
        F: parseInt(cell(9)),
        N: parseInt(cell(10)),
      };
    }

    const history = await historyPromise;

    mergeEffectiveIntoSemesters(history, effectiveCourses);

    return NextResponse.json(
      {
        success: true,
        overall: {
          cgpa,
          curriculum,
        },
        semesters: history,
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    console.error(err);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
