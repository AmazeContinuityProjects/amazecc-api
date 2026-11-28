/**
 * Encrypted reminders ("option B", AmazeCC owner, 2026-11).
 *
 * The app works out the student's coming reminders (a class in 10 minutes,
 * an exam tomorrow) and encrypts each one on the device with an AES-GCM key
 * that never leaves it. This server stores only `(send_at, ciphertext)` per
 * push subscription and, when the time comes, pushes the ciphertext; the
 * app's service worker decrypts and shows it. The server never sees course
 * names, rooms or seats, only when a push is due.
 *
 * A batch replaces every pending reminder for that subscription, so the app
 * re-uploads after each sync and nothing stale is left behind.
 */

export const MAX_REMINDERS = 200;
export const MAX_CIPHERTEXT = 2048; // base64 chars per reminder
export const MAX_AHEAD_MS = 15 * 86_400_000;

export interface ReminderRow {
  sendAt: Date;
  payload: string;
}

export interface ReminderBatch {
  endpoint: string;
  auth: string;
  reminders: ReminderRow[];
}

/** Validates and normalises a POST body; returns an error string on failure. */
export function parseReminderBatch(body: unknown, now = Date.now()): ReminderBatch | string {
  if (!body || typeof body !== 'object') return 'invalid_body';
  const b = body as Record<string, unknown>;
  const endpoint = typeof b.endpoint === 'string' ? b.endpoint : '';
  const auth = typeof b.auth === 'string' ? b.auth : '';
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1024) return 'invalid_endpoint';
  if (!auth || auth.length > 256) return 'invalid_auth';
  if (!Array.isArray(b.reminders)) return 'invalid_reminders';
  if (b.reminders.length > MAX_REMINDERS) return 'too_many_reminders';

  const reminders: ReminderRow[] = [];
  for (const r of b.reminders) {
    if (!r || typeof r !== 'object') return 'invalid_reminder';
    const { at, c } = r as { at?: unknown; c?: unknown };
    const t = typeof at === 'string' ? Date.parse(at) : NaN;
    if (!Number.isFinite(t)) return 'invalid_time';
    if (typeof c !== 'string' || !c || c.length > MAX_CIPHERTEXT || !/^[A-Za-z0-9+/=_-]+$/.test(c)) {
      return 'invalid_ciphertext';
    }
    // Past or too far out: skip quietly (clock skew, long-range exams).
    if (t < now - 60_000 || t > now + MAX_AHEAD_MS) continue;
    reminders.push({ sendAt: new Date(t), payload: c });
  }
  return { endpoint, auth, reminders };
}

/** The push body for one reminder: opaque to the push service and this server. */
export function reminderPushBody(payload: string): string {
  return JSON.stringify({ type: 'amazecc-enc', c: payload });
}
