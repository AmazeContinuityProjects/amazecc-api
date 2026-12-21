/**
 * @openapi
 * /api/events/register:
 *   post:
 *     tags:
 *       - Events
 *     summary: Auto-generated POST endpoint for /api/events/register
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
import { attr, loadHtml, select, selectFirst } from "@/lib/html/parsec";
import { vitFetch } from "@/lib/vitFetch";
import { getEventHubCookie } from "@/lib/eventHubAuth";
import { eventHubUrl } from "@/lib/upstreamUrl";
import { publicErrorMessage } from "@/lib/publicError";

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
        // Step 2: Fetch Event Preview to grab hidden tokens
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

        const html = await previewRes.text();
        const doc = loadHtml(html);

        // A login form here means the session was rejected, not that the
        // password is wrong. An expired cached session still builds a valid
        // `Cookie` header, so it gets this far and only then fails.
        if (selectFirst(doc, 'form[action="/EventHub/mainDashboard"]')) {
            const expired = Boolean(jsessionid);
            return NextResponse.json(
                {
                    error: expired
                        ? "Event Hub session expired. Log in again to refresh it."
                        : "Event Hub authentication failed. Please check your credentials.",
                    reason: expired ? "session_expired" : "invalid_credentials",
                    reauthenticate: expired,
                },
                { status: 401 }
            );
        }

        // Check if Already Registered (the Register button disappears).
        // `:contains()` is a jQuery extension Parsec does not parse, so the
        // Register-labelled buttons are matched on their text instead.
        const registerButton = [
            ...select(doc, 'form[method="POST"] button[formaction="/EventHub/registerEvent"]'),
            ...select(doc, 'form[method="POST"] button').filter((button) => button.textContent.includes("Register")),
        ];
        if (registerButton.length === 0) {
             return NextResponse.json({ status: "already_registered", message: "You have already registered for this event, or registrations are closed." }, { status: 200 });
        }

        // Step 3: Extract ALL hidden tokens from the form
        const registerParams = new URLSearchParams();
        for (const el of select(doc, 'form[method="POST"] input')) {
            const name = attr(el, 'name');
            const value = attr(el, 'value') || '';
            if (name) {
                registerParams.append(name, value);
            }
        }

        // Add the button's payload (id=eid)
        registerParams.append('id', String(eid));

        // Step 4: Submit Registration
        const registerRes = await vitFetch('https://eventhubcc.vit.ac.in/EventHub/registerEvent', {
            method: 'POST',
            body: registerParams,
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
                'Cookie': cookie,
                'User-Agent': 'Mozilla/5.0',
                'Origin': 'https://eventhubcc.vit.ac.in',
                'Referer': 'https://eventhubcc.vit.ac.in/EventHub/eventPreview'
            },
            redirect: 'manual'
        });

        const status = registerRes.status;
        const location = registerRes.headers.get('location') || '';

        // Determine outcome
        if (status === 302 || status === 303) {
            
            if (location.includes("showPaymentTC")) {
                // The user is redirected to the Terms and Conditions page. 
                // Since the frontend browser doesn't have the JSESSIONID, they can't submit the form there.
                // We must fetch it, agree to T&C, and submit it to get the final BillDesk payload!
                // The redirect target is externally supplied, so pin it to
                // Event Hub before we fetch it or hand it to the client.
                let tcUrl: string;
                try {
                    tcUrl = eventHubUrl(location);
                } catch {
                    return NextResponse.json({ error: "Unexpected payment redirect target" }, { status: 502 });
                }
                const tcRes = await vitFetch(tcUrl, {
                    headers: { 'Cookie': cookie },
                    redirect: 'manual'
                });
                
                const tcHtml = await tcRes.text();
                const tcDoc = loadHtml(tcHtml);
                const tcFormAction = attr(selectFirst(tcDoc, 'form'), 'action');
                
                if (tcFormAction && tcFormAction.includes('doPtmPayment')) {
                    const payData = new URLSearchParams();
                    for (const el of select(tcDoc, 'form input')) {
                        const name = attr(el, 'name');
                        if (name) payData.append(name, attr(el, 'value') || '');
                    }
                    
                    // Emulate checking the T&C checkbox
                    if (!payData.has('checkbox')) payData.append('checkbox', 'on');
                    
                    // The form action is parsed out of fetched HTML, so it is
                    // externally supplied as well.
                    let payUrl: string;
                    try {
                        payUrl = eventHubUrl(tcFormAction);
                    } catch {
                        return NextResponse.json({ error: "Unexpected payment form target" }, { status: 502 });
                    }
                    
                    const finalPayRes = await vitFetch(payUrl, {
                        method: 'POST',
                        body: payData,
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded',
                            'Cookie': cookie,
                            'Origin': 'https://eventhubcc.vit.ac.in',
                            'Referer': tcUrl
                        },
                        redirect: 'manual'
                    });
                    
                    if (finalPayRes.status === 200) {
                        const finalHtml = await finalPayRes.text();
                        const baseInjected = finalHtml.includes('<base') ? finalHtml : `<base href="https://eventhubcc.vit.ac.in/">\n${finalHtml}`;
                        return NextResponse.json({ status: "payment_form", html: baseInjected }, { status: 200 });
                    }
                }
            }

            // It could be a redirect to payment, or success page
            let finalUrl: string;
            try {
                finalUrl = eventHubUrl(location);
            } catch {
                return NextResponse.json({ error: "Unexpected payment redirect target" }, { status: 502 });
            }
            if (location.includes("payment") || location.includes("billdesk") || location.includes("paytm") || location.includes("razorpay")) {
                return NextResponse.json({ status: "payment_required", url: finalUrl }, { status: 200 });
            } else if (location.includes("success") || location.includes("goBackToEventList")) {
                return NextResponse.json({ status: "success", message: "Successfully registered!" }, { status: 200 });
            }
            // Generic fallback
            return NextResponse.json({ status: "redirect", url: finalUrl }, { status: 200 });
        } else if (status === 200) {
            // Rendered a page directly. It might be an auto-submitting payment form, or success/error text.
            const bodyText = await registerRes.text();
            const bodyLower = bodyText.toLowerCase();
            
            // Look for any external form or known payment keywords
            const bodyDoc = loadHtml(bodyText);
            const externalForms = select(bodyDoc, 'form').filter((el) => {
                const action = attr(el, 'action') || '';
                return action.startsWith('http') && !action.includes('eventhubcc.vit.ac.in');
            });

            if (
                externalForms.length > 0 ||
                bodyLower.includes("billdesk") || 
                bodyLower.includes("paytm") || 
                bodyLower.includes("razorpay") || 
                bodyLower.includes("pay") || 
                bodyLower.includes("payment") || 
                bodyText.includes('name="msg"') ||
                bodyText.includes('name="merchant_id"')
            ) {
                // Inject a <base> tag so relative forms submit to Event Hub, not localhost!
                const modifiedHtml = bodyText.replace('<head>', '<head><base href="https://eventhubcc.vit.ac.in/">');
                // If there's no <head>, we can prepend it
                const finalHtml = modifiedHtml.includes('<base') ? modifiedHtml : `<base href="https://eventhubcc.vit.ac.in/">\n${bodyText}`;

                return NextResponse.json({ status: "payment_form", html: finalHtml }, { status: 200 });
            }

            // Fallback success
            return NextResponse.json({ status: "success", message: "Successfully registered!" }, { status: 200 });
        } else {
            // Bad request or Server Error
            return NextResponse.json({ error: `Registration failed with status ${status}` }, { status: 400 });
        }

    } catch (err: unknown) {
        console.error(err);
        return NextResponse.json({ error: publicErrorMessage(err) }, { status: 500 });
    }
}
