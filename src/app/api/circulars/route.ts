import { NextResponse } from "@/hono/next-compat";
import VTOPClient from "@/lib/clients/VTOPClient";
import { URLSearchParams } from "url";
import { parseCirculars } from "@/lib/parsers/circulars";

/**
 * @openapi
 * /api/circulars:
 *   post:
 *     tags:
 *       - View Circulars
 *     summary: POST endpoint for /api/circulars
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
    const { cookies, authorizedID, csrf } = await req.json().catch(() => ({}));
    const cookieHeader = Array.isArray(cookies) ? cookies.join("; ") : cookies;
    if (!csrf || !authorizedID) {
      return NextResponse.json({ error: "Missing csrf or authorizedID" }, { status: 400 });
    }

    const client = VTOPClient();
    const resp = await client.post(
      "/vtop/admissions/costCentreCircularsViewPageController",
      new URLSearchParams({
        verifyMenu: "true",
        authorizedID,
        _csrf: csrf,
        nocache: Date.now().toString(),
      }).toString(),
      {
        headers: {
          Cookie: cookieHeader,
          "Content-Type": "application/x-www-form-urlencoded",
          Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
        },
      }
    );

    const data = parseCirculars(resp.data);
    return NextResponse.json({
      success: true,
      ...data,
    });
  } catch (err: unknown) {
    console.error("circulars error:", (err instanceof Error ? err.message : String(err)));
    return NextResponse.json(
      { success: false, error: (err instanceof Error ? err.message : String(err)) },
      { status: 500 }
    );
  }
}
