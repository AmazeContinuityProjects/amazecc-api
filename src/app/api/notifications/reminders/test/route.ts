import { NextRequest, NextResponse } from "@/hono/next-compat";
import { parseReminderBatch } from "@/lib/pushReminders";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rateLimit";
import { pushTo, remindersEnabled } from "@/lib/reminderSender";

/**
 * @openapi
 * /api/notifications/reminders/test:
 *   post:
 *     tags:
 *       - Notifications
 *     summary: Push one encrypted message to this browser now
 *     description: "Body `{ endpoint, p256dh, auth, c }`. Nothing is stored. Shows a student that reminders can reach the phone."
 *     responses:
 *       200:
 *         description: The push service took it
 *       400:
 *         description: Bad Request
 *       404:
 *         description: Reminders are switched off on this server
 *       410:
 *         description: The browser no longer has this address
 *       502:
 *         description: The push service did not take it
 */
export async function POST(req: NextRequest) {
  if (!remindersEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const batch = parseReminderBatch({ ...body, reminders: [{ at: new Date().toISOString(), c: body?.c }] });
  if (typeof batch === "string") return NextResponse.json({ error: batch }, { status: 400 });
  for (const [key, max] of [
    [`reminder-test:${batch.endpoint}`, 5],
    [`reminder-test-ip:${getClientIp(req)}`, 60],
  ] as const) {
    const rate = checkRateLimit(key, max, 60_000);
    if (!rate.allowed) return rateLimitResponse(rate.retryAfterMs);
  }
  const outcome = await pushTo(batch, batch.reminders[0].payload);
  if (outcome === "sent") return NextResponse.json({ success: true });
  return NextResponse.json({ error: outcome }, { status: outcome === "gone" ? 410 : 502 });
}
