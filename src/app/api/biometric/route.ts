/**
 * @openapi
 * /api/biometric:
 *   post:
 *     tags:
 *       - Attendance
 *     summary: Student biometric punch log
 *     description: >
 *       Scrapes VTOP `/vtop/getStudViewBioList` for the last N days (default 7,
 *       max 30) or a specific `fromDate` (`DD-MMM-YYYY`) and returns daily
 *       biometric punch records.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - cookies
 *               - authorizedID
 *               - csrf
 *             properties:
 *               cookies:
 *                 type: string
 *               authorizedID:
 *                 type: string
 *               csrf:
 *                 type: string
 *               days:
 *                 type: number
 *                 description: Number of days back from today (1-30, default 7)
 *               fromDate:
 *                 type: string
 *                 description: Single date in DD-MMM-YYYY format (overrides days)
 *     responses:
 *       200:
 *         description: Biometric attendance log
 *       400:
 *         description: Bad Request
 *       500:
 *         description: Internal Server Error
 */

import { publicErrorMessage } from "@/lib/publicError";
import { NextResponse } from "@/hono/next-compat";
import VTOPClient, { getVtopReferer } from "@/lib/clients/VTOPClient";
import { URLSearchParams } from "url";
import { formatVtopDateIST, parseBiometricList, type BiometricDay } from "@/lib/parsers/biometric";

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const { cookies, authorizedID, csrf, days, fromDate } = body as {
      cookies?: string | string[];
      authorizedID?: string;
      csrf?: string;
      days?: number;
      fromDate?: string;
    };

    const cookieHeader = Array.isArray(cookies) ? cookies.join("; ") : cookies;
    if (!csrf || !authorizedID || !cookieHeader) {
      return NextResponse.json({ success: false, error: "Missing cookies, csrf, or authorizedID" }, { status: 400 });
    }

    const dates: string[] = [];
    if (typeof fromDate === "string" && fromDate.trim()) {
      dates.push(fromDate.trim());
    } else {
      const count = Math.min(30, Math.max(1, Number(days) || 7));
      const now = new Date();
      for (let i = 0; i < count; i++) {
        const d = new Date(now.getTime() - i * 24 * 60 * 60 * 1000);
        dates.push(formatVtopDateIST(d));
      }
    }

    const client = VTOPClient();
    const headers = {
      Cookie: cookieHeader,
      "Content-Type": "application/x-www-form-urlencoded",
      Referer: getVtopReferer(),
    };

    const results = await Promise.all(
      dates.map(async (dateStr): Promise<BiometricDay | null> => {
        const resp = await client.post(
          "/vtop/getStudViewBioList",
          new URLSearchParams({
            authorizedID: String(authorizedID),
            fromDate: dateStr,
            _csrf: String(csrf),
            x: Date.now().toString(),
          }).toString(),
          {
            headers,
            maxRedirects: 0,
            validateStatus: (s: number) => s < 400 || s === 302,
          }
        );

        const biometric = parseBiometricList(String(resp.data ?? ""));
        return biometric.length > 0 ? { date: dateStr, biometric } : null;
      })
    );

    const BioMetricData = results.filter((d): d is BiometricDay => d !== null);
    return NextResponse.json({ success: true, BioMetricData });
  } catch (err: unknown) {
    console.error("biometric error:", err instanceof Error ? err.message : String(err));
    return NextResponse.json(
      { success: false, error: publicErrorMessage(err) },
      { status: 500 }
    );
  }
}
