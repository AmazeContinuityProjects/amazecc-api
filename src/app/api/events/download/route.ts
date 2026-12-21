/**
 * @openapi
 * /api/events/download:
 *   post:
 *     tags:
 *       - Events
 *     summary: Auto-generated POST endpoint for /api/events/download
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               url:
 *                 type: string
 *               username:
 *                 type: string
 *               password:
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

import { NextResponse } from "@/hono/next-compat";
import { vitFetch } from "@/lib/vitFetch";
import { getEventHubCookie } from "@/lib/eventHubAuth";
import { eventHubUrl } from "@/lib/upstreamUrl";
import { publicErrorMessage } from "@/lib/publicError";

export async function POST(req: Request) {
    try {
        const { username, password, jsessionid, url } = await req.json().catch(() => ({}));

        if (!username && !jsessionid) {
            return NextResponse.json({ error: "Missing username or jsessionid" }, { status: 400 });
        }
        if (!url) {
            return NextResponse.json({ error: "Missing url" }, { status: 400 });
        }

        const cookie = await getEventHubCookie({ username, password, jsessionid });

        if (!cookie) {
            // Distinguish "we hold no credentials" from "these credentials were
            // rejected". An expired cached session never reaches here (it builds
            // a cookie fine and fails later on the login page), so this is a real
            // credentials problem, but the message should still say which.
            const noCreds = !username && !password;
            return NextResponse.json(
                {
                    error: noCreds
                        ? "No Event Hub credentials were supplied."
                        : "Event Hub authentication failed. Please check your credentials.",
                    reason: noCreds ? "missing_credentials" : "invalid_credentials",
                },
                { status: 401 }
            );
        }
        // Fetch the file. The caller supplies `url`, so it must be pinned to
        // Event Hub: otherwise this becomes an SSRF proxy that also hands our
        // session cookie to a host of the caller's choosing.
        let fileUrl: string;
        try {
            fileUrl = eventHubUrl(url);
        } catch {
            return NextResponse.json({ error: "Invalid url" }, { status: 400 });
        }

        const fileRes = await vitFetch(fileUrl, {
            headers: { 'Cookie': cookie, 'User-Agent': 'Mozilla/5.0' },
            redirect: 'follow'
        });
        
        if (!fileRes.ok) {
            return NextResponse.json({ error: `Failed to download file from Event Hub. Status: ${fileRes.status}` }, { status: 500 });
        }

        const contentType = fileRes.headers.get("content-type") || "application/pdf";
        let contentDisposition = fileRes.headers.get("content-disposition");
        
        if (!contentDisposition) {
            const isCert = url.toLowerCase().includes('certificate');
            contentDisposition = `attachment; filename="${isCert ? 'Certificate' : 'Receipt'}.pdf"`;
        }

        // Stream the file directly to the client without buffering in memory
        return new NextResponse(fileRes.body as unknown as BodyInit, {
            status: 200,
            headers: {
                "Content-Type": contentType,
                "Content-Disposition": contentDisposition
            }
        });

    } catch (error: unknown) {
        console.error("Download Proxy Error:", error);
        return NextResponse.json({ error: publicErrorMessage(error) }, { status: 500 });
    }
}
