# Encrypted class and exam reminders

The AmazeCC app (redesign branch) plans a student's coming reminders on the
phone (a class in 10 minutes, an exam the evening before and an hour before)
and encrypts each one with an AES-GCM key that never leaves the device. This
API stores only **when** to push and the **ciphertext**; the app's service
worker decrypts the push and shows it. Course names, rooms and seats never
reach the server.

## Pieces

| File | What |
|---|---|
| `src/lib/pushReminders.ts` | Batch validation (max 200, next 15 days, base64 ciphertext ≤ 2 KB) + push body |
| `src/app/api/notifications/reminders/route.ts` | `POST` replaces a subscription's pending reminders; `DELETE` removes them |
| `src/app/api/admin/migrate/route.ts` | `push_reminders` table (cascades with `push_subscriptions`) |
| `src/app/api/cron/reminders/route.ts` | Sends due reminders (drops ones > 30 min late), prunes dead subscriptions |

`POST` / `DELETE` take `{ endpoint, auth, ... }`: the push subscription's own
endpoint and `auth` secret must match a stored row, so only that browser can
set its reminders.

## To deploy

1. Deploy this branch.
2. Run `/api/admin/migrate` once (creates `push_reminders`).
3. Keep `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `CRON_SECRET`
   set (already used by the VITOL reminders).
4. Make sure the cron calls `/api/cron/reminders` every 5 minutes.

Until this is deployed the app's upload gets a 404 and stays quiet.

Tests: `src/lib/pushReminders.test.ts`.
