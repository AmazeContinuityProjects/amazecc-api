import { NextResponse } from "@/hono/next-compat";
import type { HttpResponse } from "@/lib/clients/httpClient";
import VTOPClient from "@/lib/clients/VTOPClient";
import { getCaptcha } from "../../login/captcha";
import { solveCaptcha } from "../../login/solveCaptcha";
import { getDbPool } from "@/lib/db";
import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";
import { checkRateLimit, rateLimitResponse, getClientIp } from "@/lib/rateLimit";
import { requireLinkedRegNo, signCabshareToken } from "@/lib/cabshareAuth";

export async function POST(req: Request) {
    const rl = checkRateLimit(`cabshare-auth:${getClientIp(req)}`, 5, 60000);
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs);

    try {
        const body = await req.json().catch(() => ({}));
        const { username, password, phone_number } = body;

        // Amaze ID: the register number is already verified, so no VTOP login.
        if (!username && !password && req.headers.get("authorization")) {
            const reg = await requireLinkedRegNo(req);
            if (reg instanceof NextResponse) return reg;
            // An empty phone number means "not given yet"; every other route refuses it.
            const { rows } = await getDbPool().query(
                `INSERT INTO cabshare_users (name, phone_number, reg_number)
                 VALUES ($1, '', $1)
                 ON CONFLICT (reg_number) DO UPDATE SET updated_at = NOW()
                 RETURNING user_id, name, phone_number, reg_number`,
                [reg]
            );
            return NextResponse.json({ success: true, user: rows[0], phone_required: !rows[0].phone_number?.trim() });
        }

        const normalizedPhone = typeof phone_number === "string" ? phone_number.trim() : "";

        if (!username || !password || !normalizedPhone) {
            return NextResponse.json({ success: false, error: "Phone number is required to use cab-share" }, { status: 400 });
        }

        // 1. Authenticate with VTOP to verify identity
        const captchaRes = await getCaptcha();
        if ("error" in captchaRes) {
            return NextResponse.json({ success: false, error: captchaRes.error }, { status: 500 });
        }

        const { captchaBase64, cookies, csrf } = captchaRes;
        const captcha = await solveCaptcha(captchaBase64);
        const client = VTOPClient();

        const loginRes = await client.post(
            "/vtop/login",
            new URLSearchParams({ _csrf: csrf, username, password, captchaStr: captcha }).toString(),
            {
                headers: { Cookie: cookies.join("; "), "Content-Type": "application/x-www-form-urlencoded" },
                maxRedirects: 0,
                validateStatus: (s) => s < 400 || s === 302,
            }
        );

        const loginCookies = loginRes.headers["set-cookie"];
        const allCookies = [...(cookies || []), ...(loginCookies || [])].join("; ");

        // Handle 302 Redirect for Dashboard
        let dashboardRes: HttpResponse;
        if (loginRes.status === 302 && loginRes.headers.location) {
            dashboardRes = await client.get(loginRes.headers.location, { headers: { Cookie: allCookies } });
        } else {
            dashboardRes = await client.get("/vtop/open/page", { headers: { Cookie: allCookies } });
        }

        if (!/authorizedidx/i.test(dashboardRes.data)) {
            return NextResponse.json({ success: false, message: "Invalid Username / Password" }, { status: 401 });
        }

        const dash = loadHtml(dashboardRes.data);
        const new_csrf = attr(selectFirst(dash, 'input[name="_csrf"]'), "value") as string;
        const authorizedID = attr(selectFirst(dash, "#authorizedID"), "value") || attr(selectFirst(dash, 'input[name="authorizedid"]'), "value") || username.toUpperCase();

        // 2. Fetch Profile to get Name
        const profileRes = await client.post(
            "/vtop/studentsRecord/StudentProfileAllView",
            new URLSearchParams({ verifyMenu: "true", authorizedID, _csrf: new_csrf, nocache: Date.now().toString() }).toString(),
            {
                headers: {
                    Cookie: allCookies,
                    "Content-Type": "application/x-www-form-urlencoded",
                    Referer: "https://vtopcc.vit.ac.in/vtop/open/page",
                },
            }
        );

        const prof = loadHtml(profileRes.data);
        let name = "";
        for (const row of select(prof, "table tr")) {
            const cols = select(row, "td");
            if (cols.length >= 2) {
                const label = text(cols[0]).toUpperCase();
                if (label.includes("STUDENT NAME")) {
                    name = text(cols[1]);
                }
            }
        }

        if (!name) name = "Student"; // Fallback

        // 3. Upsert into database
        const pool = getDbPool();
        const upsertQuery = `
            INSERT INTO cabshare_users (name, phone_number, reg_number)
            VALUES ($1, $2, $3)
            ON CONFLICT (reg_number) 
            DO UPDATE SET name = EXCLUDED.name, phone_number = EXCLUDED.phone_number, updated_at = NOW()
            RETURNING user_id, name, phone_number, reg_number
        `;
        const { rows } = await pool.query(upsertQuery, [name, normalizedPhone, authorizedID]);

        return NextResponse.json({
            success: true,
            user: rows[0],
            // Send as `Authorization: Bearer <token>` on every other cab-share call.
            token: signCabshareToken(rows[0].reg_number),
        });

    } catch (err: unknown) {
        console.error("CabShare Auth Error:", err);
        return NextResponse.json({ success: false, error: "Cab-share sign-in failed" }, { status: 500 });
    }
}
