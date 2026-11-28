import { describe, expect, it } from 'vitest';
import { MAX_REMINDERS, parseReminderBatch, reminderPushBody } from './pushReminders';

const NOW = Date.parse('2026-11-24T04:00:00Z');
const ok = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', auth: 'k3y' };

describe('parseReminderBatch', () => {
    it('keeps upcoming reminders and skips past or far-future ones', () => {
        const r = parseReminderBatch(
            {
                ...ok,
                reminders: [
                    { at: '2026-11-24T05:00:00Z', c: 'QUJD' },
                    { at: '2026-11-20T05:00:00Z', c: 'QUJD' },
                    { at: '2027-02-01T05:00:00Z', c: 'QUJD' },
                ],
            },
            NOW,
        );
        expect(typeof r).toBe('object');
        expect((r as { reminders: unknown[] }).reminders).toHaveLength(1);
    });

    it('rejects bad input', () => {
        expect(parseReminderBatch(null, NOW)).toBe('invalid_body');
        expect(parseReminderBatch({ ...ok, endpoint: 'http://x' , reminders: [] }, NOW)).toBe('invalid_endpoint');
        expect(parseReminderBatch({ ...ok, reminders: [{ at: 'soon', c: 'QUJD' }] }, NOW)).toBe('invalid_time');
        expect(parseReminderBatch({ ...ok, reminders: [{ at: '2026-11-24T05:00:00Z', c: '<script>' }] }, NOW)).toBe(
            'invalid_ciphertext',
        );
        const many = Array.from({ length: MAX_REMINDERS + 1 }, () => ({ at: '2026-11-24T05:00:00Z', c: 'QUJD' }));
        expect(parseReminderBatch({ ...ok, reminders: many }, NOW)).toBe('too_many_reminders');
    });

    it('wraps the ciphertext without adding anything readable', () => {
        expect(JSON.parse(reminderPushBody('QUJD'))).toEqual({ type: 'amazecc-enc', c: 'QUJD' });
    });
});
