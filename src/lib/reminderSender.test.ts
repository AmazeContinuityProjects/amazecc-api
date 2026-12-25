import { beforeEach, describe, expect, it, vi } from "vitest";

const { query, sendNotification } = vi.hoisted(() => ({ query: vi.fn(), sendNotification: vi.fn() }));
vi.mock("./db", () => ({ getDbPool: () => ({ query }) }));
vi.mock("web-push", () => ({ default: { sendNotification, setVapidDetails: vi.fn() } }));

import { reminderHealth, remindersEnabled, sendDueReminders } from "./reminderSender";

const NOW = Date.parse("2026-12-25T04:00:00Z");
const row = (minutesLate: number, endpoint = "https://fcm.googleapis.com/fcm/send/a") => ({
  send_at: new Date(NOW - minutesLate * 60_000),
  payload: "QUJD",
  endpoint,
  p256dh: "BPub",
  auth: "k3y",
});

beforeEach(() => {
  query.mockReset().mockResolvedValue({ rows: [] });
  sendNotification.mockReset().mockResolvedValue({});
});

describe("sendDueReminders", () => {
  it("pushes only the ciphertext", async () => {
    query.mockResolvedValueOnce({ rows: [row(0)] });
    expect(await sendDueReminders(NOW)).toBe(1);
    expect(JSON.parse(sendNotification.mock.calls[0][1])).toEqual({ type: "amazecc-enc", c: "QUJD" });
  });

  it("drops reminders that are too late, and unknown addresses", async () => {
    query.mockResolvedValueOnce({ rows: [row(11), row(0, "https://127.0.0.1/x")] });
    expect(await sendDueReminders(NOW)).toBe(0);
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("forgets a browser that is gone, and still sends the rest", async () => {
    sendNotification.mockRejectedValueOnce({ statusCode: 410 });
    query.mockResolvedValueOnce({ rows: [row(0, "https://fcm.googleapis.com/gone"), row(0)] });
    expect(await sendDueReminders(NOW)).toBe(1);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("DELETE FROM reminder_devices"), [
      "https://fcm.googleapis.com/gone",
    ]);
    expect(query).toHaveBeenLastCalledWith(expect.stringContaining("reminder_totals"), [1, 1, 0]);
  });

  it("puts a reminder back when the push service has a problem, but not when it refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    sendNotification.mockRejectedValueOnce({ statusCode: 503 }).mockRejectedValueOnce({ statusCode: 400 });
    query.mockResolvedValueOnce({ rows: [row(2, "https://fcm.googleapis.com/busy"), row(0)] });
    expect(await sendDueReminders(NOW)).toBe(0);
    const back = query.mock.calls.filter(([sql]) => String(sql).includes("INSERT INTO push_reminders"));
    expect(back).toHaveLength(1);
    // The first due time is kept, so it still ends after ten minutes.
    expect(back[0][1]).toEqual([["https://fcm.googleapis.com/busy"], ["2026-12-25T03:58:00.000Z"], ["QUJD"]]);
  });
});

it("says when reminders are stuck", async () => {
  query.mockResolvedValueOnce({ rows: [{ waiting: 3, sent: 5, failed: 0, late: 0 }] });
  expect(await reminderHealth()).toMatchObject({ ok: false, waiting: 3 });
});

it("stays off unless it is switched on and has its keys", () => {
  const keys = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b" } as unknown as NodeJS.ProcessEnv;
  expect(remindersEnabled(keys)).toBe(false);
  expect(remindersEnabled({ ...keys, REMINDERS: "1" })).toBe(true);
  expect(remindersEnabled({ REMINDERS: "1" } as unknown as NodeJS.ProcessEnv)).toBe(false);
});
