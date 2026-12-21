/**
 * @openapi
 * /api/events:
 *   get:
 *     tags:
 *       - Events
 *     summary: Auto-generated GET endpoint for /api/events
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               {}:
 *                 type: object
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
import { attr, loadHtml, select, selectFirst, text } from "@/lib/html/parsec";
import { vitFetch } from "@/lib/vitFetch";
import { publicErrorMessage } from "@/lib/publicError";

export async function GET() {
    try {
        const response = await vitFetch('https://eventhubcc.vit.ac.in/EventHub/', {
            method: 'GET',
            headers: {
                'User-Agent': 'Mozilla/5.0'
            }
        });

        if (!response.ok) {
            throw new Error(`Failed to load Event Hub: ${response.status}`);
        }

        const html = await response.text();
        const doc = loadHtml(html);
        const extractedEvents: unknown[] = [];

        for (const card of select(doc, '#events .card')) {
            const title = text(selectFirst(card, '.card-title span'));
            const eid = attr(selectFirst(card, 'button[name="eid"]'), 'value') || '';

            if (!title || !eid) continue;

            let eligibility = '';
            let type = '';
            let date = '';
            let location = '';
            let price = '';
            let posterUrl = '';

            // Extract poster image: search raw card HTML for any image URL pattern
            const cardInner = card.innerHTML || '';
            const cardOuter = card.outerHTML || cardInner;
            const searchHtml = cardOuter + cardInner;

            const imgSrcMatch = searchHtml.match(/<img[^>]+src=["']([^"']+)["']/i);
            if (imgSrcMatch) posterUrl = imgSrcMatch[1];

            if (!posterUrl) {
                const bgMatch = searchHtml.match(/background(?:-image)?\s*:\s*url\(['"]?([^'")]+)['"]?\)/i);
                if (bgMatch) posterUrl = bgMatch[1];
            }

            if (posterUrl && !posterUrl.startsWith('http') && !posterUrl.startsWith('data:')) {
                posterUrl = posterUrl.startsWith('/')
                    ? `https://eventhubcc.vit.ac.in${posterUrl}`
                    : `https://eventhubcc.vit.ac.in/EventHub/${posterUrl}`;
            }

            for (const div of select(card, 'div')) {
                const divHtml = div.innerHTML || '';
                const divText = text(div);

                if (divHtml.includes('fa-people-carry-box') || divHtml.includes('fa-user-large')) {
                    eligibility = divText;
                } else if (divText.startsWith('(') && divText.endsWith(')')) {
                    type = divText.replace('(', '').replace(')', '');
                } else if (divHtml.includes('fa-calendar-days')) {
                    date = divText;
                } else if (divHtml.includes('fa-map-location-dot')) {
                    location = divText;
                } else if (divHtml.includes('fa-indian-rupee-sign')) {
                    price = divText;
                }
            }

            extractedEvents.push({
                eid,
                title,
                eligibility,
                type,
                date,
                location,
                price,
                posterUrl
            });
        }

        return NextResponse.json(extractedEvents, { status: 200 });
    } catch (err: unknown) {
        console.error(err);
        return NextResponse.json({ error: publicErrorMessage(err) }, { status: 500 });
    }
}
