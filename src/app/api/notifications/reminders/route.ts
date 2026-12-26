import { NextRequest, NextResponse } from "@/hono/next-compat";
import { getDbPool } from "@/lib/db";
import { parseReminderBatch } from "@/lib/pushReminders";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rateLimit";
import { remindersEnabled } from "@/lib/reminderSender";

/**
 * @openapi
 * /api/notifications/reminders:
 *   get:
 *     tags:
 *       - Notifications
 *     summary: The public key browsers must subscribe with
 *     responses:
 *       200:
 *         description: "`{ publicKey }`"
 *       404:
 *         description: Reminders are switched off on this server
 *   post:
 *     tags:
 *       - Notifications
 *     summary: Replace this browser's pending encrypted reminders
 *     description: >
 *       Body `{ endpoint, p256dh, auth, reminders: [{ at: ISO time, c: base64 ciphertext }] }`.
 *       The first three are the browser's own push subscription. Reminders are
 *       encrypted on the device; the server stores them without a student ID
 *       and pushes each one at `at`. An empty list forgets the browser.
 *     responses:
 *       200:
 *         description: Stored
 *       400:
 *         description: Bad Request
 *       403:
 *         description: The address is known with different keys
 *       404:
 *         description: Reminders are switched off on this server
 */
/** The app asks for the key, so the website and this server can never use different ones. */
export async function GET() {
  if (!remindersEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY });
}

export async function POST(req: NextRequest) {
  if (!remindersEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  // Generous: a whole hostel can share one address.
  const rate = checkRateLimit(`reminders:${getClientIp(req)}`, 300, 60_000);
  if (!rate.allowed) return rateLimitResponse(rate.retryAfterMs);
  const batch = parseReminderBatch(await req.json().catch(() => null));
  if (typeof batch === "string") return NextResponse.json({ error: batch }, { status: 400 });

  let client;
  try {
    if (!batch.reminders.length) {
      await getDbPool().query(`DELETE FROM reminder_devices WHERE endpoint = $1 AND auth = $2`, [batch.endpoint, batch.auth]);
      return NextResponse.json({ success: true, stored: 0 });
    }
    client = await getDbPool().connect();
    await client.query("BEGIN");
    // `auth` is known only to that browser, so nobody else can replace its reminders.
    const device = await client.query(
      `INSERT INTO reminder_devices (endpoint, p256dh, auth) VALUES ($1, $2, $3)
       ON CONFLICT (endpoint) DO UPDATE SET updated_at = now()
         WHERE reminder_devices.auth = EXCLUDED.auth AND reminder_devices.p256dh = EXCLUDED.p256dh
       RETURNING 1`,
      [batch.endpoint, batch.p256dh, batch.auth],
    );
    if (device.rowCount === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "wrong_keys" }, { status: 403 });
    }
    await client.query(`DELETE FROM push_reminders WHERE endpoint = $1`, [batch.endpoint]);
    await client.query(
      `INSERT INTO push_reminders (endpoint, send_at, payload)
       SELECT $1, * FROM unnest($2::timestamptz[], $3::text[])`,
      [batch.endpoint, batch.reminders.map((r) => r.sendAt.toISOString()), batch.reminders.map((r) => r.payload)],
    );
    await client.query("COMMIT");
    return NextResponse.json({ success: true, stored: batch.reminders.length });
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => {});
    console.error("[reminders] store failed:", (error as { code?: string }).code ?? (error as Error).name);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  } finally {
    client?.release();
  }
}
