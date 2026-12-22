import { NextResponse } from "@/hono/next-compat";
import type { HttpClient } from "@/lib/clients/httpClient";
import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";
import type { Node } from "parsec-web";
import getVitolClient from "@/lib/clients/VitolClient";



interface Assingment {
    name: string;
    opens: string;
    done: boolean;
    day: number;
    month: number;
    year: number;
    url: string;
}



/**
 * @openapi
 * /api/vitol-data:
 *   post:
 *     tags:
 *       - Vitol-data
 *     summary: POST endpoint for /api/vitol-data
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
 *               vitolSite:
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
        const {  username, pass, vitolSite  } = await req.json().catch(()=>({}));
        if (!username || !pass || !vitolSite) {
            return NextResponse.json({ error: "Username, password and vitolSite are required." }, { status: 400 });
        }

        const result = await ScrapeVitolData(username, pass, vitolSite);

        return NextResponse.json(result, { status: 200 });
    } catch (err: unknown) {
        console.error(err);
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}



async function ScrapeVitolData(username: string, password: string, vitolSite: string): Promise<Assingment[]> {
    try {
        const VitolClient = getVitolClient(vitolSite);
        const getRes = await VitolClient.get("/login/index.php");
        const cookies = getRes.headers["set-cookie"]?.join("; ") || "";

        const loginDoc = loadHtml(getRes.data);
        const token = attr(selectFirst(loginDoc, 'input[name="logintoken"]'), "value") || "";

        const formData = new URLSearchParams();
        formData.append("logintoken", token.toString());
        formData.append("username", username);
        formData.append("password", password);

        const postRes = await VitolClient.post("/login/index.php", formData.toString(), {
            headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                "Cookie": cookies
            },
            maxRedirects: 0,
            validateStatus: () => true
        });

        const loginCookies = postRes.headers["set-cookie"]?.join("; ") || cookies;
        const redirectUrl = postRes.headers.location;

        const redirectRes = await VitolClient.get(redirectUrl, {
            headers: {
                Cookie: loginCookies
            }
        });

        const sesskeyMatch = redirectRes.data.match(/"sesskey":"([^"]+)"/);
        const sesskey = sesskeyMatch?.[1];

        if (!sesskey) {
            throw new Error("Cannot find sesskey");
        }

        const now = new Date();

        const currentMonth = now.getMonth() + 1;
        const currentYear = now.getFullYear();


        let nextMonth = currentMonth + 1;
        let nextYear = currentYear;

        if (nextMonth > 12) {
            nextMonth = 1;
            nextYear++;
        }

        const calendarEventsCurrent = extractCalendarEvents(redirectRes.data);

        // const prevMonthHTML = await fetchCalendarMonthHTML(
        //     sesskey,
        //     prevYear,
        //     prevMonth,
        //     loginCookies
        // );

        const nextMonthHTML = await fetchCalendarMonthHTML(
            sesskey,
            nextYear,
            nextMonth,
            loginCookies,
            VitolClient
        );

        // const calendarEventsPrev = extractCalendarEvents(prevMonthHTML);
        const calendarEventsNext = extractCalendarEvents(nextMonthHTML);

        const allEvents = [
            // ...calendarEventsPrev,
            ...calendarEventsCurrent,
            ...calendarEventsNext
        ];

        const urlSet = new Set<string>();
        const finalResults: Assingment[] = [];

        for (const dayData of allEvents) {
            for (const ev of (dayData as Record<string, unknown>).events as Array<Record<string, unknown> & { link: string }>) {
                try {
                    const eventRes = await VitolClient.get(ev.link, {
                        headers: {
                            Cookie: loginCookies
                        }
                    });

                    const eventDoc = loadHtml(eventRes.data);

                    const courseCodeFull = text(
                        selectFirst(eventDoc, "ol.breadcrumb li.breadcrumb-item a")
                    );
                    const courseNameFull = attr(
                        selectFirst(eventDoc, "ol.breadcrumb li.breadcrumb-item a"),
                        "title"
                    ) || "";
                    const assignmentName = text(selectFirst(eventDoc, "h1.h2"));
                    const name = `${courseCodeFull}/${courseNameFull}/${assignmentName}`;

                    const opensText = parentText(
                        select(eventDoc, "div.activity-dates strong").filter((el) => {
                            const strongText = domText(el);
                            return strongText.includes("Opens:") || strongText.includes("Opened:");
                        })
                    )
                        .replace(/Opens:|Opened:/, "")
                        .trim();

                    const isDone = select(eventDoc, "table.quizattemptsummary").some(
                        (table) => domText(table).includes("Finished")
                    );

                    if (!urlSet.has(ev.link)) {
                        urlSet.add(ev.link);

                        finalResults.push({
                            name,
                            opens: opensText,
                            done: isDone,
                            day: dayData.day as number,
                            month: dayData.month as number,
                            year: dayData.year as number,
                            url: ev.link
                        });
                    }

                } catch (err: unknown) {
                    console.error("❌ Failed parsing:", ev.link, (err instanceof Error ? err.message : String(err)));
                }
            }
        }
        return finalResults;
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

async function fetchCalendarMonthHTML(sesskey: string, year: number, month: number, cookies: string, VitolClient: HttpClient): Promise<string> {
    const body = [
        {
            index: 0,
            methodname: "core_calendar_get_calendar_monthly_view",
            args: {
                year: String(year),
                month: String(month),
                courseid: 1,
                day: 1,
                view: "monthblock"
            }
        }
    ];

    const res = await VitolClient.post(
        `/lib/ajax/service.php?sesskey=${encodeURIComponent(sesskey)}&info=core_calendar_get_calendar_monthly_view`,
        JSON.stringify(body),
        {
            headers: {
                "Content-Type": "application/json",
                Cookie: cookies
            }
        }
    );
    return res.data[0]?.data?.html || "";
}
