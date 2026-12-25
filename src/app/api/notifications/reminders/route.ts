import { NextRequest, NextResponse } from "@/hono/next-compat";
import { getDbPool } from "@/lib/db";
import { isPushEndpoint, parseReminderBatch } from "@/lib/pushReminders";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rateLimit";
import { remindersEnabled } from "@/lib/reminderSender";

const limit = (req: NextRequest) => {
  // Generous: a whole hostel can share one address.
  const r = checkRateLimit(`reminders:${getClientIp(req)}`, 300, 60_000);
  return r.allowed ? null : rateLimitResponse(r.retryAfterMs);
};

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
 *       and pushes each one at `at`.
 *     responses:
 *       200:
 *         description: Stored
 *       400:
 *         description: Bad Request
 *       403:
 *         description: The address is known with different keys
 *       404:
 *         description: Reminders are switched off on this server
 *   delete:
 *     tags:
 *       - Notifications
 *     summary: Forget this browser and its pending reminders
 *     responses:
 *       200:
 *         description: Removed
 */
/** The app asks for the key, so the website and this server can never use different ones. */
export async function GET() {
  if (!remindersEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY });
}

export async function POST(req: NextRequest) {
  if (!remindersEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const limited = limit(req);
  if (limited) return limited;
  const batch = parseReminderBatch(await req.json().catch(() => null));
  if (typeof batch === "string") return NextResponse.json({ error: batch }, { status: 400 });

  let client;
  try {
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
    if (batch.reminders.length) {
      await client.query(
        `INSERT INTO push_reminders (endpoint, send_at, payload)
         SELECT $1, * FROM unnest($2::timestamptz[], $3::text[])`,
        [batch.endpoint, batch.reminders.map((r) => r.sendAt.toISOString()), batch.reminders.map((r) => r.payload)],
      );
    }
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

export async function DELETE(req: NextRequest) {
  if (!remindersEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const limited = limit(req);
  if (limited) return limited;
  const body = (await req.json().catch(() => null)) as { endpoint?: unknown; auth?: unknown } | null;
  if (!isPushEndpoint(body?.endpoint) || typeof body?.auth !== "string") {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  try {
    await getDbPool().query(`DELETE FROM reminder_devices WHERE endpoint = $1 AND auth = $2`, [body.endpoint, body.auth]);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[reminders] remove failed:", (error as { code?: string }).code ?? (error as Error).name);
    return NextResponse.json({ error: "Database error" }, { status: 500 });
  }
}
