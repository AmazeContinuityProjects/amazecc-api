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

/** gone: the browser dropped its address. retry: the push service had a problem. */
type Outcome = "sent" | "gone" | "refused" | "retry";

/**
 * Takes the reminders that are due and pushes them. Taking and deleting is one
 * statement that skips rows another copy holds, so two copies never send the
 * same one. A reminder the push service could not take goes back for the next
 * minute, until it is too late to be useful.
 */
export async function sendDueReminders(now = Date.now()): Promise<number> {
  const pool = getDbPool();
  const again: DueRow[] = [];
  const total = { sent: 0, failed: 0, late: 0 };
  for (;;) {
    const { rows } = await pool.query<DueRow>(
      `DELETE FROM push_reminders r
       USING reminder_devices d
       WHERE d.endpoint = r.endpoint
         AND r.id IN (SELECT id FROM push_reminders WHERE send_at <= now()
                      ORDER BY send_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
       RETURNING r.send_at, r.payload, d.endpoint, d.p256dh, d.auth`,
    );
    const age = (r: DueRow) => now - new Date(r.send_at).getTime();
    const due = rows.filter((r) => age(r) <= TOO_LATE_MS && isPushEndpoint(r.endpoint));
    total.late += rows.filter((r) => age(r) > TOO_LATE_MS).length;
    for (let i = 0; i < due.length; i += PARALLEL) {
      const part = due.slice(i, i + PARALLEL);
      const outcomes = await Promise.all(part.map(sendOne));
      outcomes.forEach((o, n) => {
        if (o === "sent") total.sent++;
        else if (o === "retry") again.push(part[n]);
        else total.failed++;
      });
    }
    if (rows.length < BATCH) break;
  }
  // Put back only now, so this run does not pick them up again at once.
  if (again.length) {
    await pool.query(
      `INSERT INTO push_reminders (endpoint, send_at, payload)
       SELECT t.* FROM unnest($1::text[], $2::timestamptz[], $3::text[]) AS t(endpoint, send_at, payload)
       JOIN reminder_devices d ON d.endpoint = t.endpoint`,
      [again.map((r) => r.endpoint), again.map((r) => new Date(r.send_at).toISOString()), again.map((r) => r.payload)],
    );
  }
  if (total.sent || total.failed || total.late) {
    await pool.query(
      `INSERT INTO reminder_totals AS t (day, sent, failed, late)
       VALUES ((now() AT TIME ZONE 'Asia/Kolkata')::date, $1, $2, $3)
       ON CONFLICT (day) DO UPDATE SET sent = t.sent + $1, failed = t.failed + $2, late = t.late + $3`,
      [total.sent, total.failed, total.late],
    );
  }
  return total.sent;
}

/** Pushes one encrypted message to one browser. */
export async function pushTo(to: { endpoint: string; p256dh: string; auth: string }, payload: string): Promise<Outcome> {
  try {
    await webpush.sendNotification(
      { endpoint: to.endpoint, keys: { p256dh: to.p256dh, auth: to.auth } },
      reminderPushBody(payload),
      { TTL: TOO_LATE_MS / 1000, urgency: "high", timeout: 10_000 },
    );
    return "sent";
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 404 || status === 410) return "gone";
    // The address itself is private, so only the status is logged.
    console.error("[reminders] push failed:", status ?? (error as Error).name);
    return !status || status === 429 || status >= 500 ? "retry" : "refused";
  }
}

async function sendOne(row: DueRow): Promise<Outcome> {
  const outcome = await pushTo(row, row.payload);
  if (outcome === "gone") {
    // Forget the browser and its reminders.
    await getDbPool()
      .query(`DELETE FROM reminder_devices WHERE endpoint = $1`, [row.endpoint])
      .catch(() => {});
  }
  return outcome;
}

/** Whether due reminders are leaving, with today's totals. For an uptime check. */
export async function reminderHealth() {
  const { rows } = await getDbPool().query<{ waiting: number; sent: number; failed: number; late: number }>(
    `SELECT (SELECT count(*)::int FROM push_reminders WHERE send_at < now() - interval '3 minutes') AS waiting,
            coalesce(t.sent, 0) AS sent, coalesce(t.failed, 0) AS failed, coalesce(t.late, 0) AS late
     FROM (SELECT 1) one
     LEFT JOIN reminder_totals t ON t.day = (now() AT TIME ZONE 'Asia/Kolkata')::date`,
  );
  const today = rows[0];
  return { ok: today.waiting === 0, ...today };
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
