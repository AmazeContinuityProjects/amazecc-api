/**
 * @openapi
 * /api/course-page:
 *   post:
 *     tags:
 *       - Course Page
 *     summary: Auto-generated POST endpoint for /api/course-page
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               formData:
 *                 type: string
 *               authorizedID:
 *                 type: string
 *               cookies:
 *                 type: string
 *               csrf:
 *                 type: string
 *     responses:
 *       200:
 *         description: Successful response
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               example:
 *                 success: true
 *                 data: "sample_value"
 *                 results: "sample_value"
 *       400:
 *         description: Bad Request
 *       401:
 *         description: Unauthorized
 *       500:
 *         description: Internal Server Error
 */

import { NextResponse } from "@/hono/next-compat";
import VTOPClient from "@/lib/clients/VTOPClient";
import { URLSearchParams } from "url";
import { parseCoursePage } from "@/lib/parsers/course-page";
import { parseVtopHtml } from "@/lib/parsers/auto-parse";
import { parseCourseClasses } from "@/lib/parsers/course-classes";
import { parseCoursePageMaterials } from "@/lib/parsers/course-page-materials";

export async function POST(req: Request) {
  try {
    const { cookies, authorizedID, csrf, formData } = await req.json().catch(() => ({}));
    const cookieHeader = Array.isArray(cookies) ? cookies.join("; ") : cookies;
    if (!csrf || !authorizedID) {
      return NextResponse.json({ error: "Missing csrf or authorizedID" }, { status: 400 });
    }

    const client = VTOPClient();
    const baseHeaders = {
      Cookie: cookieHeader,
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: "https://vtopcc.vit.ac.in/vtop/academics/common/StudentCoursePage",
    };

    const pageResp = await client.post(
      "/vtop/academics/common/StudentCoursePage",
      new URLSearchParams({
        verifyMenu: "true",
        authorizedID,
        _csrf: csrf,
        nocache: Date.now().toString(),
      }).toString(),
      { headers: baseHeaders }
    );

    // Session-priming is best-effort: VTOP sometimes 404s these warmers (e.g. an
    // unknown slotId) even though the session is primed fine by the first call.
    // A priming failure must not sink the whole detail fetch — log and continue.
    const prime = async (label: string, url: string, body: Record<string, string>) => {
      try {
        await client.post(url, new URLSearchParams(body).toString(), { headers: baseHeaders });
      } catch (err) {
        console.warn(`course-page priming ${label} failed (continuing):`, err instanceof Error ? err.message : String(err));
      }
    };

    if (formData) {
      const { semesterSubId, courseCode, slotId, faculty } = formData;
      const ts = Date.now().toString();

      let ajaxUrl: string;
      let ajaxParams: Record<string, string>;

      if (formData.viewDetail) {
        // Prime session sequentially (even for current semester)
        await prime("getCourseForCoursePage", "/vtop/getCourseForCoursePage", { _csrf: csrf, paramReturnId: "getCourseForCoursePage", semSubId: formData.semSubId || "", authorizedID, x: ts });
        if (formData.slotId && formData.faculty) {
          await prime("getSlotIdForCoursePage", "/vtop/getSlotIdForCoursePage", { _csrf: csrf, classId: formData.classId, praType: "source", paramReturnId: "getSlotIdForCoursePage", semSubId: formData.semSubId || "", authorizedID, x: ts });
          await prime("getFacultyForCoursePage", "/vtop/getFacultyForCoursePage", { _csrf: csrf, classId: formData.classId, slotId: formData.slotId, praType: "source", paramReturnId: "getFacultyForCoursePage", semSubId: formData.semSubId || "", authorizedID, x: ts });
        }
        ajaxUrl = "/vtop/processViewStudentCourseDetail";
        ajaxParams = {
          _csrf: csrf,
          semSubId: formData.semSubId,
          erpId: formData.erpId,
          classId: formData.classId,
          authorizedID,
          x: ts,
        };
      } else if (semesterSubId && !courseCode) {
        ajaxUrl = "/vtop/getCourseForCoursePage";
        ajaxParams = {
          _csrf: csrf,
          paramReturnId: "getCourseForCoursePage",
          semSubId: semesterSubId,
          authorizedID,
          x: ts,
        };
      } else if (courseCode && !slotId) {
        ajaxUrl = "/vtop/getSlotIdForCoursePage";
        ajaxParams = {
          _csrf: csrf,
          classId: courseCode,
          praType: "source",
          paramReturnId: "getSlotIdForCoursePage",
          semSubId: semesterSubId,
          authorizedID,
          x: ts,
        };
      } else if (slotId && !faculty) {
        ajaxUrl = "/vtop/getFacultyForCoursePage";
        ajaxParams = {
          _csrf: csrf,
          classId: courseCode,
          slotId,
          praType: "source",
          paramReturnId: "getFacultyForCoursePage",
          semSubId: semesterSubId,
          authorizedID,
          x: ts,
        };
      } else if (faculty) {
        // Prime session sequentially (even for current semester)
        await prime("getCourseForCoursePage", "/vtop/getCourseForCoursePage", { _csrf: csrf, paramReturnId: "getCourseForCoursePage", semSubId: semesterSubId || "", authorizedID, x: ts });
        await prime("getSlotIdForCoursePage", "/vtop/getSlotIdForCoursePage", { _csrf: csrf, classId: courseCode, praType: "source", paramReturnId: "getSlotIdForCoursePage", semSubId: semesterSubId || "", authorizedID, x: ts });
        await prime("getFacultyForCoursePage", "/vtop/getFacultyForCoursePage", { _csrf: csrf, classId: courseCode, slotId, praType: "source", paramReturnId: "getFacultyForCoursePage", semSubId: semesterSubId || "", authorizedID, x: ts });

        ajaxUrl = "/vtop/getCourseDetailsForCoursePage";
        ajaxParams = {
          _csrf: csrf,
          classId: courseCode,
          slotId,
          faculty,
          praType: "source",
          paramReturnId: "getCourseDetailsForCoursePage",
          semSubId: semesterSubId,
          authorizedID,
          x: ts,
        };
      } else {
        return NextResponse.json({ error: "Invalid formData" }, { status: 400 });
      }

      let dataResp;
      try {
        dataResp = await client.post(
          ajaxUrl,
          new URLSearchParams(ajaxParams).toString(),
          { headers: baseHeaders }
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`course-page ${ajaxUrl} failed (semSubId=${ajaxParams.semSubId ?? ""} classId=${ajaxParams.classId ?? ""} slotId=${ajaxParams.slotId ?? ""}):`, msg);
        return NextResponse.json({ success: false, error: `VTOP ${ajaxUrl} failed: ${msg}` }, { status: 502 });
      }

      if (formData.viewDetail || ajaxUrl === "/vtop/getCourseDetailsForCoursePage") {
        const parsed = parseVtopHtml(dataResp.data);
        const classOptions = parseCourseClasses(dataResp.data);
        const materials = parseCoursePageMaterials(dataResp.data);
        return NextResponse.json({
          success: true,
          ...parsed,
          results: {
            ...parsed,
            classOptions,
            materials,
          },
        });
      }

      const parsed = parseVtopHtml(dataResp.data);
      return NextResponse.json({ success: true, results: parsed });
    }

    const data = parseCoursePage(pageResp.data);
    return NextResponse.json({
      success: true,
      ...data,
    });
  } catch (err: unknown) {
    console.error("course-page error:", (err instanceof Error ? err.message : String(err)));
    return NextResponse.json(
      { success: false, error: (err instanceof Error ? err.message : String(err)) },
      { status: 500 }
    );
  }
}
