/**
 * Parsers for the two VTOP attendance HTML responses.
 *
 * VTOP's attendance page now renders a single 10-column table
 * (#AttendanceDetailDataTable) instead of the old wider table:
 *
 *   Sl.No. | Class Group | Course Detail | Class Detail | Faculty Detail |
 *   Attended Classes/Days | Total Classes | Attendance Percentage |
 *   Debar Status | Attendance Detail
 *
 * - "Course Detail" packs `CODE - Title - Type` into one cell.
 * - "Class Detail" packs `classId - slot - venue` into one cell.
 * - The eye link calls `callStudentAttendanceDetailDisplay(semesterSubId,
 *   registerNumber, courseId, courseType)` instead of the old
 *   `processViewAttendanceDetail(classId, slotName)`.
 *
 * The detail response holds two tables: a one-row summary
 * (#StudentCourseDetailDataTable) and the day-wise rows
 * (#StudentAttendanceDetailDataTable).
 */
import { attr, loadHtml, select, selectFirst } from "@/lib/html/parsec";
import type { Node } from "parsec-web";
import type { attendanceItem } from "@/types/data/attendance";

export type AttendanceDetailKey = {
    semesterSubId: string;
    registerNumber: string;
    courseId: string;
    courseType: string;
};

export type LegacyAttendanceDetailKey = {
    classId: string;
    slotName: string;
};

export type AttendanceDetail = {
    entries: Array<{ date: string; status: string }>;
    registrationDate: string | null;
    attendanceDate: string | null;
};

const DETAIL_CALL_RE =
    /callStudentAttendanceDetailDisplay\(\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'\s*\)/;

const LEGACY_DETAIL_CALL_RE =
    /processViewAttendanceDetail\(\s*'([^']*)'\s*,\s*'([^']*)'\s*\)/;

/** Course-type suffixes VTOP appends to the "Course Detail" cell. */
const TYPE_SUFFIX_RE = /\b(?:lab|theory|soft\s*skill|embedded|only|project|seminar|virtual)\b/i;

function normalized(cells: Node[], index: number): string {
    return (cells[index]?.textContent ?? "").replace(/\s+/g, " ").trim();
}

function parseCount(raw: string): number | null {
    if (!raw) return null;
    const value = Number.parseInt(raw, 10);
    return Number.isFinite(value) ? value : null;
}

/** Split "CODE - Title - Type" (extra dashes in the title are preserved). */
function parseCourseDetail(raw: string): { code: string; title: string; typeLabel: string } {
    const parts = raw
        .split(/\s+-\s+/)
        .map((part) => part.trim())
        .filter(Boolean);
    const code = parts[0] ?? "";
    if (parts.length < 3) {
        return { code, title: parts.slice(1).join(" - "), typeLabel: "" };
    }
    const last = parts[parts.length - 1]!;
    if (TYPE_SUFFIX_RE.test(last)) {
        return { code, title: parts.slice(1, -1).join(" - "), typeLabel: last };
    }
    return { code, title: parts.slice(1).join(" - "), typeLabel: "" };
}

/** Split "classId - slot - venue" (venue itself may contain dashes). */
function parseClassDetail(raw: string): { classId: string; slot: string; venue: string } {
    const parts = raw
        .split(/\s+-\s+/)
        .map((part) => part.trim())
        .filter(Boolean);
    return {
        classId: parts[0] ?? "",
        slot: parts[1] ?? "",
        venue: parts.slice(2).join(" - "),
    };
}

/** Read the new eye-link arguments out of an `onclick` attribute. */
export function extractDetailKey(onclick: string | null | undefined): AttendanceDetailKey | null {
    if (typeof onclick !== "string") return null;
    const match = onclick.match(DETAIL_CALL_RE);
    if (!match) return null;
    const [, semesterSubId, registerNumber, courseId, courseType] = match;
    return { semesterSubId, registerNumber, courseId, courseType };
}

/** Some VTOP deployments still emit the pre-change eye link. */
export function extractLegacyDetailKey(
    onclick: string | null | undefined
): LegacyAttendanceDetailKey | null {
    if (typeof onclick !== "string") return null;
    const match = onclick.match(LEGACY_DETAIL_CALL_RE);
    if (!match) return null;
    const [, classId, slotName] = match;
    return { classId, slotName };
}

/** Parse the /vtop/processViewStudentAttendance response. */
export function parseAttendanceHtml(html: string): attendanceItem[] {
    const doc = loadHtml(html);
    const table = selectFirst(doc, "#AttendanceDetailDataTable");
    const root = table ?? selectFirst(doc, "#getStudentDetails table");
    const attendance: attendanceItem[] = [];
    if (!root) return attendance;

    for (const row of select(root, "tbody tr")) {
        const cols = select(row, "td");
        // DataTables' "No data available" placeholder has a single cell.
        if (cols.length < 10) continue;

        const courseDetail = normalized(cols, 2);
        const classInfo = parseClassDetail(normalized(cols, 3));
        const { code, title, typeLabel } = parseCourseDetail(courseDetail);
        const isLab = /^l/i.test(classInfo.slot) || /lab/i.test(typeLabel);
        const courseCode = code ? `${code}${isLab ? "(L)" : "(T)"}` : courseDetail;

        attendance.push({
            slNo: normalized(cols, 0),
            courseCode,
            courseTitle: title || courseDetail,
            courseType: typeLabel || null,
            slotName: classInfo.slot,
            faculty: normalized(cols, 4) || null,
            // These live in the detail response now; populated in fetchDetail().
            registrationDate: null,
            attendanceDate: null,
            attendedClasses: parseCount(normalized(cols, 5)),
            totalClasses: parseCount(normalized(cols, 6)),
            attendancePercentage: normalized(cols, 7) || null,
            viewLink: attr(selectFirst(cols[9], "a"), "onclick") || null,
            classId: classInfo.classId || null,
            slotVenue: classInfo.venue || null,
        });
    }

    return attendance;
}

/** Parse the /vtop/processViewAttendanceDetail response. */
export function parseAttendanceDetailHtml(html: string): AttendanceDetail {
    const doc = loadHtml(html);
    const entries: AttendanceDetail["entries"] = [];

    const dayWise = selectFirst(doc, "#StudentAttendanceDetailDataTable");
    if (dayWise) {
        for (const row of select(dayWise, "tbody tr")) {
            const cols = select(row, "td");
            if (cols.length < 5) continue;
            entries.push({
                date: normalized(cols, 1),
                status: normalized(cols, 4),
            });
        }
    } else {
        // Pre-change detail payloads had a single day-wise table whose first
        // row was the header.
        let seen = 0;
        for (const row of select(doc, "table.table tr")) {
            if (seen++ === 0) continue;
            const cols = select(row, "td");
            if (cols.length < 5) continue;
            entries.push({ date: normalized(cols, 1), status: normalized(cols, 4) });
        }
    }

    const summaryRow = selectFirst(doc, "#StudentCourseDetailDataTable tbody tr");
    const summaryCells = summaryRow ? select(summaryRow, "td") : [];
    return {
        entries,
        registrationDate: summaryCells.length >= 5 ? normalized(summaryCells, 4) || null : null,
        attendanceDate: summaryCells.length >= 6 ? normalized(summaryCells, 5) || null : null,
    };
}
