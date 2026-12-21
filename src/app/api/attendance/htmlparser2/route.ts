import { NextResponse, after } from "@/hono/next-compat";
import VTOPClient from "@/lib/clients/VTOPClient";
import { URLSearchParams } from "url";
import fetchTimetable from "@/lib/fetchTimeTable.htmlparser2";
import { attendanceItem, courseItem } from "@/types/data/attendance";
import {
    parseAttendanceHtml,
    parseAttendanceDetailHtml,
    extractDetailKey,
    extractLegacyDetailKey,
} from "@/lib/parseAttendance";

import { getMarks } from "@/lib/marks.htmlparser2";
import { parseStudentProfile } from "@/lib/parsers/student-profile.htmlparser2";
import {
    ensureSchema,
    ownerKeyFor,
    recordEnrollment,
} from "@/lib/marksStats";

async function batchAll<T, R>(
  items: T[],
  fn: (item: T) => Promise<R>,
  concurrency: number
): Promise<R[]> {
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

function mergeAttendanceWithTimetable(attendance: attendanceItem[], timetable: courseItem[]): attendanceItem[] {
    const merged: attendanceItem[] = [];

    timetable.forEach(tt => {
        const ttCourseCode = tt.courseCode.trim();
        const attEntry = attendance.find(att =>
            (att?.courseCode?.split(" ")[0] ?? "").trim() === ttCourseCode
        );

        const cleanedVenue = tt.slotVenue
            ? (() => {
                const cleaned = tt.slotVenue.replace(/\s+/g, " ").trim();
                const matches = cleaned.match(/[A-Z]+\d*\s*-\s*\d+\s*[A-Z]?/g);
                return matches ? matches[matches.length - 1] : null;
            })()
            : null;

        if (attEntry) {
            merged.push({
                ...attEntry,
                classId: tt.classId,
                credits: tt.LTPJC?.split(" ")[4] || null,
                slotVenue: cleanedVenue,
                category: tt.category || null,
            });
        } else {
            merged.push({
                slNo: null,
                courseCode: tt.courseCode,
                courseTitle: tt.course,
                courseType: null,
                slotName: "NILL",
                faculty: tt.facultyDetails || null,
                registrationDate: null,
                attendanceDate: null,
                attendedClasses: null,
                totalClasses: null,
                attendancePercentage: null,
                viewLink: null,
                classId: tt.classId,
                credits: tt.LTPJC?.split(" ")[4] || null,
                slotVenue: cleanedVenue,
                category: tt.category || null,
            });
        }
    });
    return merged;
}

/**
 * Backup/experimental attendance route fully swapped to htmlparser2 + css-select/domutils
 * for HTML parsing: timetable, marks, and student profile parsing (via *.htmlparser2 helpers)
 * while attendance/detail parsing uses the shared cheerio-based parser.
 * Original /api/attendance remains unchanged.
 */
export async function POST(req: Request) {
    try {
        const { cookies, authorizedID, csrf, semesterId } = await req.json().catch(() => ({}));

        const cookieHeader = Array.isArray(cookies) ? cookies.join("; ") : cookies;

        if (!csrf || !authorizedID)
            throw new Error("Cannot find _csrf or authorizedID");

        const client = VTOPClient();

        const ttRes = await client.post(
            "/vtop/processViewStudentAttendance",
            new URLSearchParams({
                authorizedID: String(authorizedID),
                semesterSubId: semesterId ?? "",
                _csrf: String(csrf),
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

        const courseInfo: courseItem[] = await fetchTimetable(
            cookieHeader,
            authorizedID,
            csrf,
            (semesterId as string)
        );
        const courseCreditMap: Record<string, number> = {};
        courseInfo.forEach(course => {
            courseCreditMap[course.courseCode.trim()] = parseFloat(course.LTPJC?.split(" ")[4] || "0");
        });

        const marksRes = await getMarks(
            cookieHeader,
            authorizedID,
            csrf,
            semesterId as string,
            client,
            courseCreditMap
        );

        if (marksRes && typeof marksRes !== "string") {
            const classIds = (marksRes.courses ?? [])
                .map((c) => c.classNbr)
                .filter((id): id is string => typeof id === "string" && id.length > 0);

            // Enrollment bookkeeping runs after the response: it must not add latency.
            after(async () => {
                try {
                    const identityRes = await client.post(
                        "/vtop/studentsRecord/StudentProfileAllView",
                        new URLSearchParams({
                            verifyMenu: "true",
                            authorizedID: String(authorizedID),
                            _csrf: String(csrf),
                            nocache: Date.now().toString(),
                        }).toString(),
                        { headers: { Cookie: cookieHeader, "Content-Type": "application/x-www/form-urlencoded" } }
                    );
                    const profile = parseStudentProfile(identityRes.data);
                    const regNumber = profile.registerNo || profile.applicationNumber;

                    if (!regNumber) {
                        console.warn("attendance(htmlparser2): no REGISTER NO in profile response — enrollment skipped");
                    } else {
                        const ownerKey = ownerKeyFor(regNumber);

                        await ensureSchema();
                        await recordEnrollment(ownerKey, classIds, Date.now());
                        console.log(`attendance(htmlparser2): enrollment recorded for ${classIds.length} classes`);
                    }
                } catch (enrollErr: unknown) {
                    console.error(
                        "attendance(htmlparser2): enrollment unavailable:",
                        enrollErr instanceof Error ? enrollErr.message : String(enrollErr)
                    );
                }
            });
        }

        const attendance: attendanceItem[] = parseAttendanceHtml(ttRes.data);

        const mergedAttendance: attendanceItem[] =
            mergeAttendanceWithTimetable(attendance, courseInfo);

        async function fetchDetail(course: attendanceItem): Promise<attendanceItem> {
            if (!course.viewLink || typeof course.viewLink !== "string") return course;

            const key = extractDetailKey(course.viewLink);
            const legacyKey = key ? null : extractLegacyDetailKey(course.viewLink);
            if (!key && !legacyKey) return course;

            try {
                const attendanceRes = await client.post(
                    "/vtop/processViewAttendanceDetail",
                    new URLSearchParams({
                        _csrf: String(csrf),
                        authorizedID: String(authorizedID),
                        x: Date.now().toString(),
                        ...(key
                            ? {
                                semesterSubId: key.semesterSubId,
                                registerNumber: key.registerNumber || String(authorizedID),
                                courseId: key.courseId,
                                courseType: key.courseType,
                            }
                            : { classId: legacyKey!.classId, slotName: legacyKey!.slotName }),
                    }).toString(),
                    {
                        headers: {
                            Cookie: cookieHeader,
                            "Content-Type": "application/x-www/form-urlencoded",
                            Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
                        },
                    }
                );

                const detail = parseAttendanceDetailHtml(attendanceRes.data);
                course.viewLink = detail.entries as unknown as typeof course.viewLink;
                if (detail.registrationDate) course.registrationDate = detail.registrationDate;
                if (detail.attendanceDate) course.attendanceDate = detail.attendanceDate;
            } catch (err: unknown) {
                console.error(
                    `Failed fetching detail for ${course.courseCode}`,
                    (err instanceof Error ? err.message : String(err))
                );
            }

            return course;
        }

        const detailedAttendance: attendanceItem[] = await batchAll(
            mergedAttendance, fetchDetail, 8
        );

        return NextResponse.json(
            { attRes: { semester: semesterId, attendance: detailedAttendance }, marksRes: marksRes },
            { status: 200 }
        );
    } catch (err: unknown) {
        console.error(err);
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}
