/**
 * Server-side marks/enrollment ingestion at attendance time.
 *
 * Mirrors amazecc-api-hono/src/routes/remote/attendance.ts: when a student
 * fetches attendance we already have a verified VTOP identity and a fresh marks
 * payload, so that is the right moment to record their contribution and class
 * enrollment. The retired /api/marks/sync write path is therefore unnecessary.
 *
 * Ingestion is best-effort — a database failure must never fail attendance.
 */
import { getDbPool } from "./db";
import {
  ensureSchema,
  OVERALL_SNAPSHOT_WEIGHTAGE,
  ownerKeyFor,
  recordContribution,
  recordEnrollment,
  type Contribution,
} from "./marksStats";
import type { CourseItem } from "../types/data/marks";

function numericValue(value: unknown): number | null {
  if (value === null || value === undefined || String(value).trim() === "" || String(value).trim() === "-") {
    return null;
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function assessmentPercent(assessment: CourseItem["assessments"][number]): number | null {
  const score = numericValue(assessment.scoredMark);
  const maximum = numericValue(assessment.maxMark);
  if (score === null || maximum === null || maximum <= 0) return null;
  const percent = (score / maximum) * 100;
  return percent >= 0 && percent <= 100 ? percent : null;
}

function assessmentTotals(course: CourseItem | undefined) {
  let weightPercent = 0;
  let weightedMarks = 0;
  for (const assessment of course?.assessments ?? []) {
    if (assessmentPercent(assessment) === null) continue;
    weightPercent += numericValue(assessment.weightagePercent) ?? 0;
    weightedMarks += numericValue(assessment.weightageMark) ?? 0;
  }
  return { weightPercent, weightedMarks };
}

/**
 * The blended overall total and the published weightage behind it.
 *
 * `available` (0–100) is how much of the course VTOP has published so far,
 * credit-blended across theory/lab exactly like `mark` — it is what the
 * class-60/class-100 milestones in `recordContribution` key off.
 */
function overallSnapshot(
  theory: CourseItem | undefined,
  lab: CourseItem | undefined,
): { mark: number; available: number } | null {
  const theoryTotals = assessmentTotals(theory);
  const labTotals = assessmentTotals(lab);

  let earned: number;
  let available: number;
  if (!theory) {
    earned = labTotals.weightedMarks;
    available = labTotals.weightPercent;
  } else if (!lab) {
    earned = theoryTotals.weightedMarks;
    available = theoryTotals.weightPercent;
  } else {
    const theoryCredits = numericValue(theory.credits);
    const labCredits = numericValue(lab.credits);
    if (theoryCredits === null || labCredits === null || theoryCredits <= 0 || labCredits <= 0) return null;
    const totalCredits = theoryCredits + labCredits;
    earned = (theoryCredits * theoryTotals.weightedMarks + labCredits * labTotals.weightedMarks) / totalCredits;
    available = (theoryCredits * theoryTotals.weightPercent + labCredits * labTotals.weightPercent) / totalCredits;
  }

  if (available <= 0) return null;
  return { mark: Math.min(100, Math.ceil((earned / available) * 100 - 1e-9)), available };
}

/** Theory/lab pairs are one course: one overall contribution plus per-assessment ones. */
export function buildMarkContributions(courses: CourseItem[]): Contribution[] {
  const groups = new Map<string, { theory?: CourseItem; lab?: CourseItem }>();
  for (const course of courses) {
    const code = course.courseCode.trim();
    if (!code || !course.classNbr) continue;
    const isLab = course.courseType.toLowerCase().includes("lab") || course.slot.toLowerCase().startsWith("l");
    const group = groups.get(code) ?? {};
    group[isLab ? "lab" : "theory"] = course;
    groups.set(code, group);
  }

  const contributions: Contribution[] = [];
  for (const group of groups.values()) {
    const classId = group.theory?.classNbr || group.lab?.classNbr;
    if (!classId) continue;

    // Overall is milestone-gated: nothing is stored until at least 60% of the
    // course weightage is published (the class-60 snapshot), then frozen
    // until the final weightage replaces it (class 100) inside
    // `recordContribution`. Per-assessment contributions below are not
    // gated — a published assessment percentage is final whenever it lands.
    const overall = overallSnapshot(group.theory, group.lab);
    if (overall !== null && overall.available >= OVERALL_SNAPSHOT_WEIGHTAGE) {
      contributions.push({
        classId,
        scope: "overall",
        mark: overall.mark,
        availableWeightage: overall.available,
      });
    }

    for (const component of ["theory", "lab"] as const) {
      for (const assessment of group[component]?.assessments ?? []) {
        const mark = assessmentPercent(assessment);
        const title = assessment.title.trim();
        if (mark === null || !title) continue;
        contributions.push({ classId, scope: "assessment", component, title, mark });
      }
    }
  }
  return contributions;
}

export interface IngestionResult {
  classes: number;
  contributions: number;
}

/**
 * Record enrollment and marks for the authenticated student. Idempotent:
 * per-assessment contributions freeze at first sight (an existing token
 * skips the row), the overall freezes at its class-60 snapshot and is
 * replaced only at final weightage, and enrollment uses ON CONFLICT DO
 * UPDATE on updated_at.
 */
export async function ingestAtAttendance(
  regNo: string,
  courses: CourseItem[],
  authorizedID: string,
): Promise<IngestionResult> {
  await ensureSchema();
  const ownerKey = ownerKeyFor(regNo);
  const now = Date.now();
  const classIds = [...new Set(courses.map((c) => c.classNbr.trim()).filter(Boolean))];
  await recordEnrollment(ownerKey, classIds, now);

  const contributions = buildMarkContributions(courses);
  if (contributions.length === 0) return { classes: classIds.length, contributions: 0 };

  const client = await getDbPool().connect();
  let written = 0;
  try {
    await client.query("BEGIN");
    for (const contribution of contributions) {
      const outcome = await recordContribution(client, ownerKey, contribution, now, {
        authorizedID,
        regNo,
      });
      if (outcome !== "skipped" && outcome !== "rejected") written++;
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  return { classes: classIds.length, contributions: written };
}
