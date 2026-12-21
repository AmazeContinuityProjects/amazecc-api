import { loadHtml, nextElement, select, selectFirst } from "@/lib/html/parsec";
import type { Node } from "parsec-web";
import { CourseItem } from "@/types/data/marks";

function textOf(node: Node | undefined): string {
  return node ? node.textContent.trim() : "";
}

/**
 * Parses the /vtop/examinations/doStudentMarkView response: one row per
 * course component, with the assessment rows living in the following
 * `tr.tableContent` nested table.
 *
 * Extracted from getMarks so the parsing is testable without a VTOP session.
 */
export function parseMarksHtml(html: string, courseCreditMap: Record<string, number>): CourseItem[] {
    const doc = loadHtml(html);
    const courses: CourseItem[] = [];

    for (const row of select(doc, "table.customTable > tbody > tr.tableContent")) {
        const cols = select(row, "td");
        if (cols.length < 9) continue;

        const courseCode = textOf(cols[2]);
        const slot = textOf(cols[7]);
        const isLab = slot.startsWith("L");

        // Prefer the most likely credit key for this component, but fall back to the other if missing.
        const primaryKey = `${courseCode}(${isLab ? "L" : "T"})`;
        const creditsValue = courseCreditMap[primaryKey] ?? 0;

        const courseData: CourseItem = {
            slNo: textOf(cols[0]),
            classNbr: textOf(cols[1]),
            courseCode,
            credits: creditsValue,
            courseTitle: textOf(cols[3]),
            courseType: textOf(cols[4]),
            courseSystem: textOf(cols[5]),
            faculty: textOf(cols[6]).replace(/\s+/g, " "),
            slot: textOf(cols[7]),
            courseMode: textOf(cols[8]),
            assessments: [],
        };

        const next = nextElement(row);
        const nestedTableRow = next && next.matches("tr.tableContent") ? next : undefined;

        if (nestedTableRow) {
            for (const assessmentRow of select(nestedTableRow, "table.customTable-level1 > tbody > tr.tableContent-level1")) {
                const assessmentCols = select(assessmentRow, "td");
                const output = (i: number): string => {
                    const cell = assessmentCols[i];
                    return cell ? textOf(selectFirst(cell, "output")) : "";
                };

                courseData.assessments.push({
                    slNo: output(0),
                    title: output(1),
                    maxMark: output(2),
                    weightagePercent: output(3),
                    status: output(4),
                    scoredMark: output(5),
                    weightageMark: output(6),
                });
            }
        }

        if (courseData.assessments.length > 0) {
            courses.push(courseData);
        }
    }

    return courses;
}
