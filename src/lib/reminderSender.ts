import webpush from "web-push";
import { getDbPool } from "./db";
import { isPushEndpoint, reminderPushBody } from "./pushReminders";

/** Later than this, a class reminder is only noise. */
const TOO_LATE_MS = 10 * 60_000;
const BATCH = 200;
const PARALLEL = 20;

interface DueRow {
  send_at: Date | string;
  payload: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * Takes the reminders that are due and pushes them. Taking and deleting is one
 * statement that skips rows another copy holds, so each is sent once at most.
 */
export async function sendDueReminders(now = Date.now()): Promise<number> {
  const pool = getDbPool();
  let sent = 0;
  for (;;) {
    const { rows } = await pool.query<DueRow>(
      `DELETE FROM push_reminders r
       USING reminder_devices d
       WHERE d.endpoint = r.endpoint
         AND r.id IN (SELECT id FROM push_reminders WHERE send_at <= now()
                      ORDER BY send_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
       RETURNING r.send_at, r.payload, d.endpoint, d.p256dh, d.auth`,
    );
    const due = rows.filter((r) => now - new Date(r.send_at).getTime() <= TOO_LATE_MS && isPushEndpoint(r.endpoint));
    for (let i = 0; i < due.length; i += PARALLEL) {
      const results = await Promise.all(due.slice(i, i + PARALLEL).map(sendOne));
      sent += results.filter(Boolean).length;
    }
    if (rows.length < BATCH) return sent;
  }
}

async function sendOne(row: DueRow): Promise<boolean> {
  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      reminderPushBody(row.payload),
      { TTL: TOO_LATE_MS / 1000, urgency: "high", timeout: 10_000 },
    );
    return true;
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    // The browser dropped this address: forget it and its reminders.
    if (status === 404 || status === 410) {
      await getDbPool()
        .query(`DELETE FROM reminder_devices WHERE endpoint = $1`, [row.endpoint])
        .catch(() => {});
    } else {
      // The address itself is private, so only the status is logged.
      console.error("[reminders] push failed:", status ?? (error as Error).name);
    }
    return false;
  }
}

/** Off unless REMINDERS=1 and the push keys are set. */
export function remindersEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.REMINDERS === "1" && !!env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && !!env.VAPID_PRIVATE_KEY;
}

/** Checks for due reminders at the start of every minute. */
export function startReminderTimer(): void {
  if (!remindersEnabled()) return;
  webpush.setVapidDetails(
    "mailto:support@uni-cc.site",
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  );
  const tick = async () => {
    try {
      await sendDueReminders();
    } catch (error) {
      console.error("[reminders] check failed:", (error as { code?: string }).code ?? (error as Error).name);
    }
    // Scheduled after the work ends, so two checks never overlap.
    setTimeout(tick, 60_000 - (Date.now() % 60_000)).unref();
  };
  setTimeout(tick, 5_000).unref();
}
