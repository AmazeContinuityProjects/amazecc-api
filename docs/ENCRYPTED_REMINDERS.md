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
| `src/lib/pushReminders.ts` | Batch validation (max 200, next 15 days, base64 ciphertext up to 2 KB, browser push services only) |
| `src/app/api/notifications/reminders/route.ts` | `GET` gives the public key to subscribe with; `POST` replaces a browser's pending reminders, and an empty list forgets the browser |
| `src/lib/reminderSender.ts` | Every minute, sends what is due; drops reminders over 10 minutes late and browsers that are gone |
| `src/app/api/notifications/reminders/test/route.ts` | Pushes one encrypted message to a browser now, for "Send a test" in the app |
| `src/app/api/notifications/reminders/status/route.ts` | 200 while reminders leave on time, 503 when stuck; point an uptime check at it |
| `src/app/api/admin/migrate/route.ts` | `reminder_devices`, `push_reminders` and `reminder_totals` tables |

The body is `{ endpoint, p256dh, auth, reminders }`: the first three are the
browser's own push subscription. No student ID is sent or stored. `auth` must
match the stored one, so only that browser can change its reminders.

Several copies of the API can run the timer: taking a reminder deletes it, so
two copies never send the same one. If the push service has a problem (429, 5xx
or no answer), the reminder goes back and is tried again each minute until it is
10 minutes late. If only the answer was lost, the phone may get it twice; both
have the same tag, so the second replaces the first.

`reminder_totals` keeps sent, failed and late counts per day, nothing about students.

## To switch on

1. Create the three tables (see `admin/migrate`).
2. Set `REMINDERS=1`. `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`
   must be a pair; the app asks the server for the public one.
3. Restart the API.

Until then the route answers 404 and the app shows reminders only while open.
