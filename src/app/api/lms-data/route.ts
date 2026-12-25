import { NextResponse } from "@/hono/next-compat";
import { attr, closest, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";
import type { Node } from "parsec-web";
import LMSClient from "@/lib/clients/LMSClient";



interface Assingment {
    name: string;
    due: string;
    done: boolean;
    day: number;
    month: number;
    year: number;
    url: string;
}



/**
 * @openapi
 * /api/lms-data:
 *   post:
 *     tags:
 *       - Lms-data
 *     summary: POST endpoint for /api/lms-data
 *     parameters:
 *       - name: id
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
 *               username:
 *                 type: string
 *               pass:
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
        const {  username, pass, moodleSession  } = await req.json().catch(()=>({}));

        // Private sign-in: the browser signed in to Moodle itself and sends only
        // the temporary session, so there is no password here to receive.
        if (typeof moodleSession === "string" && moodleSession) {
            const dashboard = await LMSClient.get("/my/", { headers: { Cookie: moodleSession } });
            if (!/"sesskey":"[^"]+"/.test(dashboard.data) || /id="login"/.test(dashboard.data)) {
                return NextResponse.json({ error: "Your Moodle session has expired.", code: "moodle_session_expired" }, { status: 401 });
            }
            return NextResponse.json(await readAssignments(dashboard.data, moodleSession), { status: 200 });
        }

        if (!username || !pass) {
            return NextResponse.json({ error: "Username and password are required." }, { status: 400 });
        }

        const result = await ScrapeLMS(username, pass);

        return NextResponse.json(result, { status: 200 });
    } catch (err: unknown) {
        console.error(err);
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}



async function ScrapeLMS(username: string, password: string): Promise<Assingment[]> {
    try {
        const getRes = await LMSClient.get("/login/index.php");
        const cookies = getRes.headers["set-cookie"]?.join("; ") || "";

        const loginDoc = loadHtml(getRes.data);
        const token = attr(selectFirst(loginDoc, 'input[name="logintoken"]'), "value") || "";

        const formData = new URLSearchParams();
        formData.append("logintoken", token.toString());
        formData.append("username", username);
        formData.append("password", password);

        const postRes = await LMSClient.post("/login/index.php", formData.toString(), {
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                "Cookie": cookies
            },
            maxRedirects: 0,
            validateStatus: () => true
        });

        const loginCookies = postRes.headers["set-cookie"]?.join("; ") || cookies;
        const redirectUrl = postRes.headers.location;

        const redirectRes = await LMSClient.get(redirectUrl, {
            headers: {
                Cookie: loginCookies
            }
        });

        if (!/"sesskey":"[^"]+"/.test(redirectRes.data)) {
            throw new Error("Cannot find sesskey");
        }

        return await readAssignments(redirectRes.data, loginCookies);
    } catch (err: unknown) {
        console.error("Error:", (err instanceof Error ? err.message : String(err)));
        throw err;
    }
}

/** Reads every assignment on a signed-in student's Moodle dashboard. */
async function readAssignments(dashboardHtml: string, loginCookies: string): Promise<Assingment[]> {
    try {
        const calendarEventsCurrent = extractCalendarEvents(dashboardHtml);

        // const prevMonthHTML = await fetchCalendarMonthHTML(
        //     sesskey,
        //     prevYear,
        //     prevMonth,
        //     loginCookies
        // );

        // const nextMonthHTML = await fetchCalendarMonthHTML(
        //     sesskey,
        //     nextYear,
        //     nextMonth,
        //     loginCookies
        // );

        // const calendarEventsPrev = extractCalendarEvents(prevMonthHTML);
        // const calendarEventsNext = extractCalendarEvents(nextMonthHTML);

        const allEvents = [
            // ...calendarEventsPrev,
            ...calendarEventsCurrent,
            // ...calendarEventsNext
        ];

        const eventPromises = (allEvents as Array<Record<string, unknown> & { events: Array<Record<string, unknown> & { link: string }> }>).flatMap((dayData) =>
            (dayData.events as Array<Record<string, unknown> & { link: string }>).map(async (ev) => {
                try {
                    const eventRes = await LMSClient.get(ev.link, {
                        headers: { Cookie: loginCookies }
                    });

                    const eventDoc = loadHtml(eventRes.data);

                    const courseLink = attr(
                        selectFirst(eventDoc, "ol.breadcrumb li.breadcrumb-item a"),
                        "href"
                    );

                    let teachers: string[] = [];

                    if (courseLink) {
                        const courseId = new URL(courseLink).searchParams.get("id");
                        const moduleId = new URL(ev.link).searchParams.get("id");

                        if (courseId && moduleId) {
                            const courseRes = await LMSClient.get(
                                `/course/view.php?id=${courseId}`,
                                { headers: { Cookie: loginCookies } }
                            );

                            teachers = extractTeacherForModule(courseRes.data, moduleId);
                        }
                    }

                    const courseCodeFull = text(
                        selectFirst(eventDoc, "ol.breadcrumb li.breadcrumb-item a")
                    );
                    const courseNameFull = attr(
                        selectFirst(eventDoc, "ol.breadcrumb li.breadcrumb-item a"),
                        "title"
                    ) || "";
                    const assignmentName = text(selectFirst(eventDoc, "h1.h2"));
                    const name = `${courseCodeFull}/${courseNameFull}/${assignmentName}`;

                    const dueText = parentText(
                        select(eventDoc, "div.activity-dates strong").filter((el) =>
                            domText(el).includes("Due:")
                        )
                    )
                        .replace("Due:", "")
                        .trim();

                    const isDone = select(eventDoc, '[data-region="completion-info"] button.btn-success').length > 0;

                    return {
                        name,
                        due: dueText,
                        done: isDone,
                        day: dayData.day as number,
                        month: dayData.month as number,
                        year: dayData.year as number,
                        url: ev.link,
                        teachers
                    };
                } catch (err: unknown) {
                    console.error("❌ Failed parsing:", ev.link, (err instanceof Error ? err.message : String(err)));
                    return null;
                }
            })
        );

        const finalResults = (await Promise.all(eventPromises))
            .filter(Boolean);

        return finalResults.filter(Boolean) as Assingment[];
    } catch (err: unknown) {
        console.error("Error:", (err instanceof Error ? err.message : String(err)));
        throw err;
    }
}

function extractCalendarEvents(html: string) {
    const doc = loadHtml(html);
    const events: Array<Record<string, unknown>> = [];

    for (const el of select(doc, "td.day.hasevent")) {
        const day = dataValue(el, "day");
        const dayLink = selectFirst(el, "a[data-day]");
        const month = dataValue(dayLink, "month") || null;
        const year = dataValue(dayLink, "year") || null;

        const dayEvents: Array<Record<string, unknown>> = [];

        for (const ev of select(el, '[data-region="event-item"] a[data-action="view-event"]')) {
            const title = select(ev, ".eventname").map(domText).join("").trim();
            const link = attr(ev, "href");
            dayEvents.push({ title, link });
        }

        events.push({ day, month, year, events: dayEvents });
    }

    return events;
}


function extractTeacherForModule(courseHTML: string, moduleId: string): string[] {
    const doc = loadHtml(courseHTML);

    const moduleEl = selectFirst(doc, `#module-${moduleId}`);
    if (!moduleEl) return [];
    const sectionEl = closest(moduleEl, 'li[id^="section-"]');
    if (!sectionEl) return [];
    const sectionTitle = text(selectFirst(sectionEl, "h3.sectionname"));
    if (!sectionTitle) return [];
    const match = sectionTitle.match(/^(Dr\.?\s+[A-Za-z.\s]+)/i);
    return match ? [(match[1] ?? "Unknown").trim()] : [sectionTitle];
}

type DataValue = string | number | boolean | null | undefined;

/** Reads a data-* attribute with cheerio's jQuery-style value coercion. */
function dataValue(node: Node | undefined, name: string): DataValue {
    const raw = attr(node, `data-${name}`);
    if (raw === undefined) return undefined;
    if (raw === "null") return null;
    if (raw === "true") return true;
    if (raw === "false") return false;
    const num = Number(raw);
    if (raw === String(num)) return num;
    if (/^\{[^]*\}$|^\[[^]*\]$/.test(raw)) {
        try {
            return JSON.parse(raw) as DataValue;
        } catch {
            /* Ignore */
        }
    }
    return raw;
}

/**
 * cheerio's `.parent().text()`: each node's parent, deduplicated in
 * first-seen order, with their text contents concatenated.
 */
function parentText(nodes: Node[]): string {
    const parents: Node[] = [];
    for (const node of nodes) {
        const parent = node.parentNode;
        if (!parent || parent.nodeType === 9) continue;
        // Parsec hands out a fresh wrapper per access, so compare node
        // identity rather than object identity.
        if (!parents.some((existing) => existing.isSameNode(parent))) {
            parents.push(parent);
        }
    }
    let result = "";
    for (const parent of parents) result += domText(parent);
    return result;
}

/** Text as cheerio's `.text()` sees it: textContent, with <br> as a newline. */
function domText(node: Node): string {
    switch (node.nodeType) {
        case 1:
            if (node.localName === "br") return "\n";
            return node.childNodes.map(domText).join("");
        case 3:
            return node.textContent;
        case 4:
            return node.childNodes.map(domText).join("");
        default:
            return "";
    }
}
