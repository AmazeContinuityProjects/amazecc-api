import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";
import type { GradeItem, SemesterGradeResult } from "@/types/data/allgrades";

/**
 * Parses one semester's `doStudentGradeView` response: the grade table plus
 * the GPA row. Returns null when the page carries no grade rows.
 *
 * Extracted from fetchAllGradesHistory so the parsing is testable without a
 * VTOP session.
 */
export function parseGradeHistoryHtml(html: string): SemesterGradeResult {
  const doc = loadHtml(html);
  const rows = select(doc, "table.table-bordered tr").slice(2);

  if (rows.length === 0) return null;

  let gpa: string | null = null;
  const grades: GradeItem[] = [];

  for (const row of rows) {
    const cols = select(row, "td");

    if (attr(row, "align") === "center") {
      const match = text(row).match(/GPA\s*:\s*([\d.]+)/i);
      if (match) gpa = match[1];
      continue;
    }

    if (cols.length < 11) continue;

    const btnCell = cols[11];
    const btn = btnCell
      ? selectFirst(btnCell, 'button[onclick^="javascript:getGradeViewDetails"]')
      : undefined;
    const onclick = attr(btn, "onclick");
    const courseId = onclick?.match(/getGradeViewDetails\('([^']+)'\)/)?.[1] || null;

    grades.push({
      slNo: text(cols[0]),
      courseCode: text(cols[1]),
      courseTitle: text(cols[2]),
      courseType: text(cols[3]),
      grandTotal: text(cols[9]),
      grade: text(cols[10]),
      courseId,
    });
  }

  return { gpa, grades };
}
