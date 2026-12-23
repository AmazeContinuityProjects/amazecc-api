import { NextResponse, after } from "@/hono/next-compat";
import VTOPClient from "@/lib/clients/VTOPClient";
import { URLSearchParams } from "url";
import fetchTimetable from "@/lib/fetchTimeTable";
import { attendanceItem, courseItem } from "@/types/data/attendance";
import {
    parseAttendanceHtml,
    parseAttendanceDetailHtml,
    extractDetailKey,
    extractLegacyDetailKey,
} from "@/lib/parseAttendance";

import { getMarks } from "@/lib/marks";
import { ingestAtAttendance } from "@/lib/attendanceIngest";
import { extractVtopRegisterNo } from "@/lib/parsers/student-profile";
import { LaneBusyError } from "@/lib/lanes";
import { publicErrorMessage } from "@/lib/publicError";
import { retryOnConnectionError } from "@/lib/retryOnConnectionError";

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
 * @openapi
 * /api/attendance:
 *   get:
 *     tags:
 *       - Attendance
 *     summary: GET endpoint for /api/attendance
 *     parameters:
 *       - name: classId
 *         in: query
 *         required: false
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Successful response
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       400:
 *         description: Bad Request
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal Server Error
 *   post:
 *     tags:
 *       - Attendance
 *     summary: POST endpoint for /api/attendance
 *     parameters:
 *       - name: classId
 *         in: query
 *         required: false
 *         schema:
 *           type: string
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               cookies:
 *                 type: string
 *               authorizedID:
 *                 type: string
 *               csrf:
 *                 type: string
 *               semesterId:
 *                 type: string
 *     responses:
 *       200:
 *         description: Successful response
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *       400:
 *         description: Bad Request
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal Server Error
 */

export async function POST(req: Request) {
    try {
        const {  cookies, authorizedID, csrf, semesterId  } = await req.json().catch(()=>({}));

        const cookieHeader = Array.isArray(cookies) ? cookies.join("; ") : cookies;

        // Hono-style contract: every failure is a JSON envelope, not a thrown
        // string that Next turns into HTML or a bare error.
        if (!csrf || !authorizedID) {
            return NextResponse.json(
                { success: false, error: "Cannot find _csrf or authorizedID" },
                { status: 400 }
            );
        }

        const client = VTOPClient();

        // The attendance list and timetable are separate VTOP pages; neither
        // request consumes the other's response. Fetch them together so their
        // network latency does not add up on the sync critical path.
        const [ttRes, courseInfo] = await Promise.all([
            client.post(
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
            ),
            fetchTimetable(cookieHeader, authorizedID, csrf, semesterId as string),
        ]);
        const courseCreditMap: Record<string, number> = {};
        courseInfo.forEach(course => {
            courseCreditMap[course.courseCode.trim()] = parseFloat(course.LTPJC?.split(" ")[4] || "0");
        });

        const attendance: attendanceItem[] = parseAttendanceHtml(ttRes.data);
        const mergedAttendance: attendanceItem[] =
            mergeAttendanceWithTimetable(attendance, courseInfo);

        // Marks and the per-course detail pages are independent of each other;
        // run them together instead of adding their latencies up.
        const [marksRes, detailedAttendance] = await Promise.all([
            getMarks(
                cookieHeader,
                authorizedID,
                csrf,
                semesterId as string,
                client,
                courseCreditMap
            ),
            batchAll(mergedAttendance, fetchDetail, 8),
        ]);

        // Auto-ingest marks and class enrollment from the verified VTOP session.
        // This replaces the retired /api/marks/sync write path and mirrors Hono.
        // Runs after the response via after() so DB work never adds latency.
        if (typeof marksRes !== "string") {
            const courses = marksRes.courses;
            after(async () => {
                try {
                    const profileRes = await client.post(
                        "/vtop/studentsRecord/StudentProfileAllView",
                        new URLSearchParams({ verifyMenu: "true", authorizedID: String(authorizedID), _csrf: String(csrf), nocache: Date.now().toString() }).toString(),
                        { headers: { Cookie: cookieHeader, "Content-Type": "application/x-www-form-urlencoded" } }
                    );
                    const regNo = extractVtopRegisterNo(profileRes.data);
                    await retryOnConnectionError("[attendance] marks/enrollment ingestion", () =>
                        ingestAtAttendance(regNo, courses, String(authorizedID)),
                    );
                } catch (err: unknown) {
                    // Optional side effect: attendance itself must stay available.
                    console.error(
                        "[attendance] marks/enrollment ingestion failed:",
                        err instanceof Error ? err.message : String(err)
                    );
                }
            });
        }

        async function fetchDetail(course: attendanceItem): Promise<attendanceItem> {
            if (!course.viewLink || typeof course.viewLink !== "string") return course;

            const key = extractDetailKey(course.viewLink);
            const legacyKey = key ? null : extractLegacyDetailKey(course.viewLink);
            if ((!key && !legacyKey) || (key && !key.registerNumber)) return course;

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
                                registerNumber: key.registerNumber,
                                courseId: key.courseId,
                                courseType: key.courseType,
                            }
                            : { classId: legacyKey!.classId, slotName: legacyKey!.slotName }),
                    }).toString(),
                    {
                        headers: {
                            Cookie: cookieHeader,
                            "Content-Type": "application/x-www-form-urlencoded",
                            Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
                        },
                    }
                );

                const detail = parseAttendanceDetailHtml(attendanceRes.data);
                course.viewLink = detail.entries as unknown as typeof course.viewLink;
                if (detail.registrationDate) course.registrationDate = detail.registrationDate;
                if (detail.attendanceDate) course.attendanceDate = detail.attendanceDate;
            } catch (err: unknown) {
                if (err instanceof LaneBusyError) throw err;
                console.error(
                    `Failed fetching detail for ${course.courseCode}`,
                    (err instanceof Error ? err.message : String(err))
                );
            }

            return course;
        }

        return NextResponse.json(
            { attRes: { semester: semesterId, attendance: detailedAttendance }, marksRes: marksRes },
            { status: 200 }
        );
    } catch (err: unknown) {
        console.error(err);
        return NextResponse.json(
            { success: false, error: publicErrorMessage(err) },
            { status: 500 }
        );
    }
}


