import { collapse, loadHtml, parseHtmlAsync, select } from "@/lib/html/parsec";
import type { Document, Node } from "parsec-web";
import VTOPClient from "@/lib/clients/VTOPClient";
import { URLSearchParams } from "url";
import { courseItem } from "@/types/data/attendance";

/**
 * Timetable fetch — one POST to /vtop/processViewTimeTable, parse the course
 * info table. Same parsing as the original; axios swapped for fetch.
 *
 * VTOP's timetable response now renders the Course cell as stacked <p> blocks
 * ("CODE - Title" on one line, "( Component Type )" on the next) and has grown
 * the table with attendance columns (Registered / Updated Date & Time,
 * Attendance Date / Type, Status & Ref. No.). Block-level <p> whitespace must be
 * collapsed, and the component type inside the parentheses decides the (L)/(T)
 * suffix on the course code.
 */

/** Collapse stacked block whitespace ("<p>A</p><p>B</p>" -> "A B") and trim. */
function clean(value: Node | undefined): string {
    return collapse(value);
}

/** Pull the parenthesised component type, e.g. " Theory Only " from "( Theory Only )". */
function componentType(courseCell: string): string {
    const match = courseCell.match(/\(([^)]*)\)/);
    return match ? match[1]!.trim() : "";
}

/** Parse the /vtop/processViewTimeTable response course-info table. */
function extractTimetable(doc: Document): courseItem[] {
    const courseInfo: courseItem[] = [];
    for (const table of select(doc, "table.table")) {
        for (const row of select(table, "tbody tr")) {
            const cells = select(row, "td");
            const courseCell = clean(cells[2]);
            // Data rows carry >= 9 cells; headers use <th> and summary rows (e.g.
            // "Total Number Of Credits") collapse to a single <td>.
            if (cells.length < 9 || !courseCell) continue;

            const slotVenueCell = clean(cells[7]);
            const typeLabel = componentType(courseCell);
            const isLab = /^L/i.test(slotVenueCell) || /lab/i.test(typeLabel);

            courseInfo.push({
                slNo: clean(cells[0]),
                course: courseCell,
                courseCode: (courseCell.split(" ")[0] || "") + (isLab ? "(L)" : "(T)"),
                LTPJC: clean(cells[3]),
                category: clean(cells[4]),
                classId: clean(cells[6]),
                slotVenue: slotVenueCell,
                facultyDetails: clean(cells[8]),
            });
        }
    }

    return courseInfo;
}

/** Synchronous parse; used by tests and small fragments. */
export function parseTimetableHtml(html: string): courseItem[] {
    return extractTimetable(loadHtml(html));
}

/** Parses on a worker thread so a 200 KB timetable does not block the event loop. */
export async function parseTimetableHtmlAsync(html: string): Promise<courseItem[]> {
    return extractTimetable(await parseHtmlAsync(html));
}

export default async function fetchTimetable(cookieHeader: string | string[], authorizedID: string, csrf: string, semesterId: string): Promise<courseItem[]> {
    const client = VTOPClient();
    const ttRes = await client.post(
        "/vtop/processViewTimeTable",
        new URLSearchParams({
            authorizedID,
            semesterSubId: semesterId,
            _csrf: csrf,
            x: Date.now().toString(),
        }).toString(),
        {
            headers: {
                Cookie: cookieHeader,
                "Content-Type": "application/x-www-form-urlencoded",
                Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
            },
        }
    );

    return parseTimetableHtmlAsync(ttRes.data);
}
