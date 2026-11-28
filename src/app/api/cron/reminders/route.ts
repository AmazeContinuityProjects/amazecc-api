import { NextResponse } from "@/hono/next-compat";
import { getDbPool } from '@/lib/db';
import webpush from 'web-push';
import crypto from 'crypto';
import { reminderPushBody } from '@/lib/pushReminders';

type Pool = ReturnType<typeof getDbPool>;

async function sendDueEncryptedReminders(pool: Pool): Promise<number> {
    const { rows } = await pool.query(
        `DELETE FROM push_reminders r
         USING push_subscriptions s
         WHERE r.endpoint = s.endpoint AND r.send_at <= now()
         RETURNING r.send_at, r.payload, s.endpoint, s.p256dh, s.auth`
    );
    const fresh = rows.filter((r) => Date.now() - new Date(r.send_at).getTime() <= 30 * 60_000);
    await Promise.allSettled(
        fresh.map((r) =>
            webpush
                .sendNotification({ endpoint: r.endpoint, keys: { p256dh: r.p256dh, auth: r.auth } }, reminderPushBody(r.payload), {
                    TTL: 1800,
                    urgency: 'high',
                })
                .catch((err) => {
                    if (err.statusCode === 404 || err.statusCode === 410) {
                        pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [r.endpoint]).catch(console.error);
                    }
                })
        )
    );
    return fresh.length;
}

// Only the scheduler may trigger reminder pushes. Vercel Cron sends
// `Authorization: Bearer $CRON_SECRET` automatically when CRON_SECRET is set;
// external schedulers must send the same header.
function isAuthorizedCron(req: Request): boolean {
    const secret = process.env.CRON_SECRET;
    if (!secret) return false;
    const given = Buffer.from(req.headers.get('authorization') || '');
    const expected = Buffer.from(`Bearer ${secret}`);
    return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}



/**
 * @openapi
 * /api/cron/reminders:
 *   post:
 *     tags:
 *       - Cron
 *     summary: POST endpoint for /api/cron/reminders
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

export async function GET(req: Request) {
    return POST(req);
}

export async function POST(req: Request) {
    if (!isAuthorizedCron(req)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    try {
        const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
        const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;

        if (!vapidPublicKey || !vapidPrivateKey) {
            console.error("VAPID keys not configured");
            return NextResponse.json({ error: "VAPID keys not configured" }, { status: 500 });
        }

        webpush.setVapidDetails(
            'mailto:support@uni-cc.site',
            vapidPublicKey,
            vapidPrivateKey
        );

        const pool = getDbPool();

        // Encrypted reminders that are due (lib/pushReminders.ts). Sent as
        // opaque ciphertext; ones more than 30 minutes late are dropped
        // unsent (a class reminder after the class is noise).
        const encryptedSent = await sendDueEncryptedReminders(pool);
        
        // Find users whose scheduled time falls within the last 6 minutes in IST
        const { rows } = await pool.query(
            `SELECT endpoint, p256dh, auth, user_id 
             FROM push_subscriptions 
             WHERE vitol_enabled = true 
               AND vitol_reminder_day = EXTRACT(DOW FROM NOW() AT TIME ZONE 'Asia/Kolkata')
               AND vitol_reminder_time >= (NOW() AT TIME ZONE 'Asia/Kolkata' - INTERVAL '6 minutes')::time 
               AND vitol_reminder_time <= (NOW() AT TIME ZONE 'Asia/Kolkata')::time`
        );

        if (rows.length === 0) {
            return NextResponse.json({ success: true, encryptedSent, message: "No reminders due at this time." });
        }

        const payload = JSON.stringify({
            title: "VITOL Course Reminder",
            body: "You have a scheduled VITOL class starting now. Tap here to open.",
            icon: '/icon.png', 
            data: { url: "https://vitolcc.vit.ac.in/" }
        });

        const sendPromises = rows.map(sub => {
            const pushSubscription = {
                endpoint: sub.endpoint,
                keys: {
                    p256dh: sub.p256dh,
                    auth: sub.auth,
                }
            };
            
            return webpush.sendNotification(pushSubscription, payload).catch(err => {
                console.error("Failed to send reminder to endpoint", sub.endpoint, err);
                if (err.statusCode === 410) {
                    pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [sub.endpoint]).catch(console.error);
                }
            });
        });

        await Promise.allSettled(sendPromises);

        return NextResponse.json({ success: true, encryptedSent, message: `Reminders sent to ${rows.length} users.` });
    } catch (error) {
        console.error("Cron Reminder error:", error);
        return NextResponse.json({ error: "Failed to run cron" }, { status: 500 });
    }
}
