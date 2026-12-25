import { NextResponse, after } from "@/hono/next-compat";
import { analyticsId } from "@/lib/analyticsId";
import { syncClubsBackground } from "@/lib/syncClubs";
import VTOPClient from "@/lib/clients/VTOPClient";
import { checkRateLimit, rateLimitResponse, getClientIp } from "@/lib/rateLimit";

import { getCaptcha, nextCaptcha } from "../login/captcha";
import { solveCaptcha } from "../login/solveCaptcha";
import { attr, loadHtml, selectFirst, text } from "@/lib/html/parsec";
import { publicErrorMessage } from "@/lib/publicError";





/**
 * @openapi
 * /api/login:
 *   post:
 *     tags:
 *       - Login
 *     summary: POST endpoint for /api/login
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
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

const VTOP_PHASE_BUDGET_MS = 50_000;
const VTOP_REQUEST_TIMEOUT_MS = 15_000;

const CAPTCHA_TRIES = 2;
const AUTHORIZED = /authorizedidx/i;
const WRONG_CAPTCHA = /invalid\s*captcha/i;

class DeadlineError extends Error {}

/** One line per login, so captcha misreads can be told from wrong passwords. Never log who it was. */
function logOutcome(outcome: "ok" | "captcha" | "password" | "password expired" | "locked" | "unknown" | "timeout" | "error"): void {
    console.log(`[login] ${outcome === "ok" ? "ok" : `failed: ${outcome}`}`);
}

/** What VTOP's login page says went wrong, as plain text. */
function vtopLoginError(html: string): string {
    return text(selectFirst(loadHtml(html), "span.text-danger[role=alert]")).replace(/\s+/g, " ").trim().slice(0, 200);
}

/** Safe to log: drops the username and anything with a digit or an @ in it. */
function withoutIdentity(message: string, student: string): string {
    return message
        .split(" ")
        .map((word) => (/[\d@]/.test(word) || (student && word.toUpperCase().includes(student)) ? "#" : word))
        .join(" ")
        .slice(0, 120);
}

function withDeadline<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        const timer = setTimeout(() => reject(new DeadlineError(message)), ms);
        work.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (err: unknown) => {
                clearTimeout(timer);
                reject(err);
            }
        );
    });
}

export async function POST(req: Request) {
    const ip = getClientIp(req);
    // Students on one campus or hostel network share an address, so the network
    // limit is loose and each student on it has their own strict one.
    const network = checkRateLimit(`login:${ip}`, 60, 60000);
    if (!network.allowed) return rateLimitResponse(network.retryAfterMs);

    try {
        const {  username, password  } = await req.json().catch(()=>({}));
        const student = String(username ?? "").trim().toUpperCase().slice(0, 64);
        const rl = checkRateLimit(`login:${ip}:${student}`, 5, 60000);
        if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs);

        const client = VTOPClient();

        const { allCookies, dashboardHtml } = await withDeadline(
            (async () => {
                let captchaRes = await getCaptcha();

                for (let attempt = 1; ; attempt++) {
                    if ("error" in captchaRes) throw new Error(captchaRes.error);
                    const { captchaBase64, cookies, csrf } = captchaRes;

                    const loginRes = await client.post(
                        "/vtop/login",
                        new URLSearchParams({
                            _csrf: csrf,
                            username,
                            password,
                            captchaStr: await solveCaptcha(captchaBase64),
                        }).toString(),
                        {
                            headers: {
                                Cookie: cookies.join("; "),
                                "Content-Type": "application/x-www-form-urlencoded",
                            },
                            maxRedirects: 0,
                            validateStatus: (s) => s < 400 || s === 302,
                            timeout: VTOP_REQUEST_TIMEOUT_MS,
                        }
                    );

                    const allCookies = [...cookies, ...(loginRes.headers["set-cookie"] || [])].join("; ");
                    const next = (loginRes.status === 302 && loginRes.headers.location) || "/vtop/open/page";
                    const dashboardRes = await client.get(next, {
                        headers: { Cookie: allCookies },
                        timeout: VTOP_REQUEST_TIMEOUT_MS,
                    });
                    const dashboardHtml = String(dashboardRes.data);

                    // A misread captcha is our mistake, so try once more before
                    // telling the student. VTOP has not looked at the password yet.
                    if (attempt < CAPTCHA_TRIES && !AUTHORIZED.test(dashboardHtml) && WRONG_CAPTCHA.test(dashboardHtml)) {
                        console.log("[login-retry] captcha misread, trying another");
                        captchaRes = await nextCaptcha({ cookies, csrf }, dashboardHtml);
                        continue;
                    }
                    return { allCookies, dashboardHtml };
                }
            })(),
            VTOP_PHASE_BUDGET_MS,
            `VTOP login did not complete within ${VTOP_PHASE_BUDGET_MS}ms`
        );

        let isAuthorized = false;

        if (AUTHORIZED.test(dashboardHtml)) {
            isAuthorized = true;
        } else if (WRONG_CAPTCHA.test(dashboardHtml)) {
            logOutcome("captcha");
            return NextResponse.json({ success: false, message: "Invalid Captcha" }, { status: 401 });
        } else if (/invalid\s*(user\s*name|login\s*id|user\s*id)\s*\/\s*password/i.test(dashboardHtml)) {
            logOutcome("password");
            return NextResponse.json({ success: false, message: "Invalid Username / Password" }, { status: 401 });
        } else if (/months/i.test(dashboardHtml)) {
            logOutcome("password expired");
            return NextResponse.json({ success: false, message: "Please visit VTOP and change your password, it has expired after the usual 3 month period"})
        }

        if (!isAuthorized) {
            const reason = vtopLoginError(dashboardHtml);
            const locked = /\b(locked|blocked|fail(ed)?\s+attempts?|maximum\s+attempts?)\b/i.test(reason);
            logOutcome(locked ? "locked" : "unknown");
            if (!locked) console.log(`[login-message] ${withoutIdentity(reason, student) || "none shown"}`);
            return NextResponse.json({
                success: false,
                message: reason ? `Login failed. VTOP says: ${reason}` : "Login failed for an unknown reason.",
            }, { status: 401 });
        }

        const dashboardDoc = loadHtml(dashboardHtml);
        const new_csrf: string = String(attr(selectFirst(dashboardDoc, 'input[name="_csrf"]'), "value") ?? "");
        let authorizedID: string =
            String(attr(selectFirst(dashboardDoc, "#authorizedID"), "value") ?? "") ||
            String(attr(selectFirst(dashboardDoc, 'input[name="authorizedid"]'), "value") ?? "");

        if (!authorizedID) {
            authorizedID = username.toUpperCase();
        }

        // Club data syncs after the response. Club identity and auth belong to
        // Amaze ID, so login only establishes the VTOP session here.
        after(() => syncClubsBackground(allCookies, new_csrf, authorizedID));

        logOutcome("ok");
        return NextResponse.json({
            success: true,
            message: "Login successful!",
            cookies: allCookies,
            csrf: new_csrf,
            authorizedID,
            analyticsId: analyticsId(authorizedID),
        }, { status: 200 });

    } catch (err: unknown) {
        logOutcome(err instanceof DeadlineError ? "timeout" : "error");
        console.error(err);
        if (err instanceof DeadlineError) {
            return NextResponse.json(
                { success: false, error: "VTOP did not respond in time. Please try again." },
                { status: 504 }
            );
        }
        return NextResponse.json(
            { success: false, error: publicErrorMessage(err, "Could not sign in to VTOP. Please try again.") },
            { status: 502 }
        );
    }
}


