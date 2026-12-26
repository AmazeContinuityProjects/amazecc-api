import { NextResponse } from "@/hono/next-compat";
import { reminderHealth, remindersEnabled } from "@/lib/reminderSender";

/**
 * @openapi
 * /api/notifications/reminders/status:
 *   get:
 *     tags:
 *       - Notifications
 *     summary: Whether reminders are leaving on time
 *     description: "`{ ok, waiting, sent, failed, late }`: today's totals (India time), nothing about students. For an uptime check."
 *     responses:
 *       200:
 *         description: Working
 *       404:
 *         description: Reminders are switched off on this server
 *       503:
 *         description: Reminders are stuck, or the database does not answer
 */
let last: { at: number; answer: Promise<{ ok: boolean }> } | null = null;

export async function GET() {
  if (!remindersEnabled()) return NextResponse.json({ error: "not_found" }, { status: 404 });
  // Public, so the database is asked at most twice a minute.
  if (!last || Date.now() - last.at > 30_000) {
    last = { at: Date.now(), answer: reminderHealth().catch(() => ({ ok: false })) };
  }
  const health = await last.answer;
  return NextResponse.json(health, { status: health.ok ? 200 : 503 });
}
