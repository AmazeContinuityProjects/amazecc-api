/**
 * Parity harness for the cheerio -> Parsec migration.
 *
 * Each case feeds real saved VTOP HTML to the current parser and snapshots
 * its JSON output. After a parser is rewritten with Parsec, this test fails
 * if any output changed.
 *
 * Fixtures come from tmp-vtop-inspect/ (repo) or ../vtop-snapshots/ (dump
 * harness output); cases are skipped when the file is absent.
 *
 * The output holds the same private data as the page (bank details, logins), so
 * it is saved in a parity-output folder beside those pages, never in src/.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseFeedbackStatus } from "./feedback-status";
import { parseCoursePage } from "./course-page";
import { parseCoursePageMaterials } from "./course-page-materials";
import { parseCourseClasses } from "./course-classes";
import { parseGradeHistoryHtml } from "../grades/parseGradeHistory";
import { parseContact } from "./contact";
import { parseBankInfo } from "./bank-info";
import { parseDayboarder } from "./dayboarder";
import { parseBiometricList } from "./biometric";
import { parseAcknowledgement } from "./acknowledgement";
import { parseCredentials } from "./credentials";
import { parseFacultyInfo } from "./faculty-info";
import { parseHodDean } from "./hod-dean";
import { parseProctor } from "./proctor";
import { parseStudentProfile } from "./student-profile";
import { parseCurriculum } from "./curriculum";
import { parseCirculars } from "./circulars";
import { parseOdDetails } from "./od-details";
import { parseTimetableHtml } from "../fetchTimeTable";
import { parseAttendanceHtml } from "../parseAttendance";
import { parseMarksHtml } from "../marksParse";
import { parseSemesterOptions } from "../socialSemester";
import { extractHeaderCells, parseTimetable } from "../socialTimetable";

const FIXTURES = path.resolve(import.meta.dirname, "../../../tmp-vtop-inspect");
const SNAPSHOTS = path.resolve(import.meta.dirname, "../../../../vtop-snapshots");

interface Case {
  name: string;
  file: string;
  run: (html: string) => unknown;
}

const CASES: Case[] = [
  { name: "feedback-status/main", file: "FeedBackStatusStudent.html", run: parseFeedbackStatus },
  { name: "feedback-status/process", file: "processViewFeedBackStatus.html", run: parseFeedbackStatus },
  { name: "course-page/initial", file: "course-page/01-initial.html", run: parseCoursePage },
  { name: "course-page/courses", file: "course-page/02-courses-CH20262701.html", run: parseCoursePage },
  { name: "course-page-materials/detail", file: "course-page/06-detail-page-BASTS101-CH2026270100036.html", run: parseCoursePageMaterials },
  { name: "course-classes/slot", file: "course-page/03-slot-BASTS101.html", run: parseCourseClasses },
  { name: "course-classes/details", file: "course-page/05-details-BASTS101-slot-7-fac-ETHNUS.html", run: parseCourseClasses },
  { name: "grades/history-CH20252601", file: "doStudentGradeView_CH20252601.html", run: parseGradeHistoryHtml },
  { name: "grades/history-CH20252605", file: "doStudentGradeView_CH20252605.html", run: parseGradeHistoryHtml },

  // From ../vtop-snapshots (scripts/vtop-dump.mjs output)
  { name: "contact", file: "contact.html", run: parseContact },
  { name: "bank-info", file: "bank-info.html", run: parseBankInfo },
  { name: "dayboarder", file: "dayboarder.html", run: parseDayboarder },
  { name: "biometric", file: "biometric.html", run: parseBiometricList },
  { name: "acknowledgement", file: "acknowledgement.html", run: parseAcknowledgement },
  { name: "credentials", file: "credentials.html", run: parseCredentials },
  { name: "faculty-info", file: "faculty-info.html", run: parseFacultyInfo },
  { name: "hod-dean", file: "hod-dean.html", run: parseHodDean },
  { name: "proctor", file: "proctor.html", run: parseProctor },
  { name: "student-profile", file: "student-profile.html", run: parseStudentProfile },
  { name: "curriculum", file: "curriculum.html", run: parseCurriculum },
  { name: "circulars", file: "circulars.html", run: parseCirculars },
  { name: "od-details", file: "od.html", run: parseOdDetails as unknown as (html: string) => unknown },
  { name: "timetable/CH20252601", file: "timetable-grid__CH20252601.html", run: parseTimetableHtml },
  { name: "timetable/CH20252605", file: "timetable-grid__CH20252605.html", run: parseTimetableHtml },
  { name: "timetable/CH20262701", file: "timetable-grid__CH20262701.html", run: parseTimetableHtml },
  { name: "attendance/CH20252601", file: "attendance__CH20252601.html", run: parseAttendanceHtml },
  { name: "attendance/CH20252605", file: "attendance__CH20252605.html", run: parseAttendanceHtml },
  { name: "attendance/CH20262701", file: "attendance__CH20262701.html", run: parseAttendanceHtml },
  { name: "marks/CH20252601", file: "marks__CH20252601.html", run: (h) => parseMarksHtml(h, {}) },
  { name: "marks/CH20252605", file: "marks__CH20252605.html", run: (h) => parseMarksHtml(h, {}) },
  { name: "marks/CH20262701", file: "marks__CH20262701.html", run: (h) => parseMarksHtml(h, {}) },
  { name: "social-semester/options", file: "timetable-page__CH20262701.html", run: parseSemesterOptions },
  { name: "social-timetable/header", file: "timetable-grid__CH20262701.html", run: extractHeaderCells },
  { name: "social-timetable/parse", file: "timetable-grid__CH20262701.html", run: (h) => parseTimetable(h, "CH20262701") },
];

interface Fixture {
  html: string;
  output: string;
}

function resolveFixture({ name, file }: Case): Fixture | null {
  for (const root of [FIXTURES, SNAPSHOTS]) {
    const candidate = path.join(root, file);
    if (fs.existsSync(candidate)) {
      return { html: candidate, output: path.join(root, "parity-output", `${name.replaceAll("/", "__")}.json`) };
    }
  }
  return null;
}

describe("parser parity (cheerio -> Parsec)", () => {
  for (const c of CASES) {
    const fixture = resolveFixture(c);
    it.skipIf(!fixture)(`${c.name} [${c.file}]`, async () => {
      const html = fs.readFileSync(fixture!.html, "utf8");
      const out = c.run(html);
      console.log(c.name, "->", JSON.stringify(out).length, "bytes");
      await expect(JSON.stringify(out, null, 2)).toMatchFileSnapshot(fixture!.output);
    });
  }
});
