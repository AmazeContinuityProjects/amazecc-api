/**
 * @openapi
 * /api/events/preview:
 *   post:
 *     tags:
 *       - Events
 *     summary: Auto-generated POST endpoint for /api/events/preview
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               eid:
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
import { loadHtml, select, selectFirst } from "@/lib/html/parsec";
import type { Node } from "parsec-web";
import { vitFetch } from "@/lib/vitFetch";
import { getEventHubCookie } from "@/lib/eventHubAuth";
import { publicErrorMessage } from "@/lib/publicError";

/** `.find(selector).not(".badge").text()`, concatenated and trimmed. */
function badgeLessText(root: Node, selector: string): string {
    return select(root, selector)
        .filter((node) => !node.matches(".badge"))
        .map((node) => node.textContent)
        .join("")
        .trim();
}

/**
 * The options cheerio's `:selected` matches for a <select>: every explicitly
 * selected option, plus the first option of a single select that has none.
 */
function selectedOptions(selectEl: Node): Node[] {
    const options = select(selectEl, "option");
    const implicit =
        !selectEl.hasAttribute("multiple") &&
        !selectEl.children.some((child) => child.localName === "option" && child.hasAttribute("selected"))
            ? selectEl.children.find((child) => child.localName === "option")
            : undefined;
    return options.filter(
        (option) => option.hasAttribute("selected") || (implicit !== undefined && option.isSameNode(implicit))
    );
}

/** cheerio's `attr("value")`, which mimics the DOM for form controls. */
function valueAttr(el: Node): string | undefined {
    const value = el.getAttribute("value");
    if (value !== undefined) return value;
    if (el.localName === "option") return el.textContent;
    if (el.localName === "input" && (el.getAttribute("type") === "radio" || el.getAttribute("type") === "checkbox")) {
        return "on";
    }
    return undefined;
}

/** Read-only cheerio `.val()` for the element types it supports. */
function formValue(el: Node): string | string[] | undefined {
    switch (el.localName) {
        case "textarea":
            return el.textContent;
        case "select": {
            const selected = selectedOptions(el);
            return el.hasAttribute("multiple")
                ? selected.map((option) => option.textContent)
                : selected[0] ? valueAttr(selected[0]) : undefined;
        }
        case "button":
        case "input":
        case "option":
            return valueAttr(el);
        default:
            return undefined;
    }
}

export async function POST(req: Request) {
    try {
        const { username, password, jsessionid, eid } = await req.json().catch(() => ({}));

        if (!eid) {
            return NextResponse.json({ error: "Missing eid" }, { status: 400 });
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
        // Fetch Event Preview
        const previewParams = new URLSearchParams({ eid: String(eid) });
        const previewRes = await vitFetch('https://eventhubcc.vit.ac.in/EventHub/eventPreview', {
            method: 'POST',
            body: previewParams,
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Cookie': cookie,
                'User-Agent': 'Mozilla/5.0'
            }
        });

        if (!previewRes.ok) {
            throw new Error(`Failed to load Event Preview: ${previewRes.status}`);
        }

        const html = await previewRes.text();
        const doc = loadHtml(html);

        // Extract description details based on actual HTML structure
        let description = '';
        const metaDetails: Record<string, string> = {};

        for (const el of select(doc, '.list-group-item')) {
            const label = select(el, '.fw-bold').map((node) => node.textContent).join('').trim();
            if (label === 'Event Description') {
                description = badgeLessText(el, 'span');
            } else if (label) {
                // Extract Participants, Event Date, Event Venue, Event Time, Conducted By
                let value = badgeLessText(el, 'span');
                // Sometimes it's inside a label inside the span
                const labelText = select(el, 'span label').map((node) => node.textContent).join('').trim();
                if (labelText) value = labelText;
                
                metaDetails[label] = value;
            }
        }

        // Extract Total Fees
        const feeInput = selectFirst(doc, '#EventFees1');
        if (feeInput) {
            metaDetails['Total Fees'] = formValue(feeInput)?.toString() || '0';
        }

        // Public poster image URL — the client renders it directly from the
        // EventHub ID instead of us proxying/fetching a base64 blob.
        const imageSrc = `https://eventhubcc.vit.ac.in/EventHub/image/?id=${encodeURIComponent(String(eid))}`;

        return NextResponse.json({
            eid,
            imageSrc,
            description,
            metaDetails
        }, { status: 200 });

    } catch (err: unknown) {
        console.error(err);
        return NextResponse.json({ error: publicErrorMessage(err) }, { status: 500 });
    }
}
