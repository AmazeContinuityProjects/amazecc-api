/**
 * Encrypted reminders ("option B", AmazeCC owner, 2026-11).
 *
 * The app works out the student's coming reminders (a class in 10 minutes,
 * an exam tomorrow) and encrypts each one on the device with an AES-GCM key
 * that never leaves it. This server stores only the browser's push address and
 * `(send_at, ciphertext)`, with no student ID, and, when the time comes, pushes the ciphertext; the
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
  p256dh: string;
  auth: string;
  reminders: ReminderRow[];
}

/**
 * The browsers' own push services. This server later sends a request to the
 * address the app gave, so any other host is refused.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
];

export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1024) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && !url.username && PUSH_HOSTS.some((h) => h.test(url.hostname));
  } catch {
    return false;
  }
}

const KEY = /^[A-Za-z0-9+/=_-]+$/;

/** Validates and normalises a POST body; returns an error string on failure. */
export function parseReminderBatch(body: unknown, now = Date.now()): ReminderBatch | string {
  if (!body || typeof body !== 'object') return 'invalid_body';
  const b = body as Record<string, unknown>;
  const { endpoint, auth, p256dh } = b;
  if (!isPushEndpoint(endpoint)) return 'invalid_endpoint';
  if (typeof auth !== 'string' || auth.length > 64 || !KEY.test(auth)) return 'invalid_auth';
  if (typeof p256dh !== 'string' || p256dh.length > 128 || !KEY.test(p256dh)) return 'invalid_key';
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
  return { endpoint, p256dh, auth, reminders };
}

/** The push body for one reminder: opaque to the push service and this server. */
export function reminderPushBody(payload: string): string {
  return JSON.stringify({ type: 'amazecc-enc', c: payload });
}
