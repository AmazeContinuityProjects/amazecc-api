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
| `src/app/api/admin/migrate/route.ts` | `reminder_devices` and `push_reminders` tables |

The body is `{ endpoint, p256dh, auth, reminders }`: the first three are the
browser's own push subscription. No student ID is sent or stored. `auth` must
match the stored one, so only that browser can change its reminders.

Several copies of the API can run the timer: taking a reminder deletes it, so
each is sent once at most.

## To switch on

1. Create the two tables (see `admin/migrate`).
2. Set `REMINDERS=1`. `NEXT_PUBLIC_VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`
   must be a pair; the app asks the server for the public one.
3. Restart the API.

Until then the route answers 404 and the app shows reminders only while open.
