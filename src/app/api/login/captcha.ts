import { CaptchaResult } from "@/types/data/login";
import VTOPClient from "@/lib/clients/VTOPClient";
import { attr, loadHtml, select, selectFirst } from "@/lib/html/parsec";

const MAX_SESSIONS = 5;
const MAX_PAGES_PER_SESSION = 8;
const DEADLINE_MS = 20_000;
const REQUEST_TIMEOUT_MS = 8_000;
const RETRY_DELAY_MS = 500;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type VtopSession = { cookies: string[]; csrf: string };

/** The text captcha's image on a login page, or why there is none. */
function findCaptcha(html: string): { src: string } | { error: string } {
    const doc = loadHtml(html);
    if (select(doc, "input#gResponse").length === 1) {
        return { error: "VTOP served a reCAPTCHA challenge to this server IP" };
    }
    const src = attr(selectFirst(doc, "#captchaBlock img"), "src");
    return src ? { src } : { error: "Captcha image source not found on /vtop/login" };
}

/**
 * Gets a text captcha within one VTOP session. VTOP picks the captcha type
 * again on every page load, so a reCAPTCHA only costs one more page, not a new
 * session. `page` is a login page this session already has.
 */
async function captchaInSession(session: VtopSession, page: string | undefined, deadline: number): Promise<CaptchaResult> {
    const client = VTOPClient();
    const headers = { Cookie: session.cookies.join("; ") };
    const timeout = () => Math.max(1, Math.min(REQUEST_TIMEOUT_MS, deadline - Date.now()));
    let error = "Captcha image source not found on /vtop/login";

    for (let i = 0; i < MAX_PAGES_PER_SESSION && Date.now() < deadline; i++) {
        const html = page ?? String((await client.get("/vtop/login", { headers, timeout: timeout() })).data);
        page = undefined;

        const found = findCaptcha(html);
        if ("error" in found) {
            error = found.error;
            continue;
        }
        if (found.src.startsWith("data:image")) return { captchaBase64: found.src, ...session };

        const image = await client.get(found.src, { responseType: "arraybuffer", headers, timeout: timeout() });
        return {
            captchaBase64: "data:image/jpeg;base64," + Buffer.from(image.data, "binary").toString("base64"),
            ...session,
        };
    }
    return { error };
}

/** Starts a VTOP session and gets a text captcha for it. */
export async function getCaptcha(): Promise<CaptchaResult> {
    const client = VTOPClient();
    const deadline = Date.now() + DEADLINE_MS;
    let lastError = "unknown error";

    for (let attempt = 1; attempt <= MAX_SESSIONS; attempt++) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
            return { error: `Timed out after ${DEADLINE_MS}ms while fetching captcha. Last error: ${lastError}` };
        }
        const timeout = Math.min(REQUEST_TIMEOUT_MS, remaining);

        try {
            const setupRes = await client.get("/vtop/prelogin/setup", { timeout });
            const cookies = (setupRes.headers["set-cookie"] as unknown as string[]) || [];
            const csrf = attr(selectFirst(loadHtml(setupRes.data), "#stdForm input[name=_csrf]"), "value");

            if (csrf) {
                // VTOP answers this with the login page itself, captcha included.
                const loginPage = await client.post(
                    "/vtop/prelogin/setup",
                    new URLSearchParams({ _csrf: csrf, flag: "VTOP" }).toString(),
                    {
                        headers: {
                            Cookie: cookies.join("; "),
                            "Content-Type": "application/x-www-form-urlencoded",
                        },
                        timeout,
                    }
                );
                const captcha = await captchaInSession({ cookies, csrf }, String(loginPage.data ?? ""), deadline);
                if (!("error" in captcha)) return captcha;
                lastError = captcha.error;
            } else {
                lastError = "csrf token missing from /vtop/prelogin/setup";
            }
        } catch (err: unknown) {
            lastError = err instanceof Error ? err.message : String(err);
        }
        await sleep(RETRY_DELAY_MS);
    }

    return { error: `Failed to get a DEFAULT captcha after ${MAX_SESSIONS} attempts. Last error: ${lastError}` };
}

/** The next captcha after VTOP refused one. `page` is its error page, which already shows a new one. */
export function nextCaptcha(session: VtopSession, page: string): Promise<CaptchaResult> {
    return captchaInSession({ cookies: session.cookies, csrf: session.csrf }, page, Date.now() + REQUEST_TIMEOUT_MS);
}
