import { NextRequest, NextResponse } from 'next/server';
import { getDbPool } from '@/lib/db';
import { parseReminderBatch } from '@/lib/pushReminders';

/**
 * @openapi
 * /api/notifications/reminders:
 *   post:
 *     tags:
 *       - Notifications
 *     summary: Replace this push subscription's pending encrypted reminders
 *     description: >
 *       Body `{ endpoint, auth, reminders: [{ at: ISO time, c: base64 ciphertext }] }`.
 *       `endpoint` and `auth` must match a stored push subscription (they are
 *       the subscription's own secrets, so only that browser can set its
 *       reminders). Ciphertext is encrypted on the device; the server only
 *       stores it and pushes it at `at`.
 *     responses:
 *       200:
 *         description: Stored
 *       400:
 *         description: Bad Request
 *       404:
 *         description: Unknown subscription
 *   delete:
 *     tags:
 *       - Notifications
 *     summary: Remove every pending reminder for this subscription
 *     responses:
 *       200:
 *         description: Removed
 */
export async function POST(req: NextRequest) {
    let body: unknown;
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }
    const batch = parseReminderBatch(body);
    if (typeof batch === 'string') return NextResponse.json({ error: batch }, { status: 400 });

    const pool = getDbPool();
    const client = await pool.connect();
    try {
        const sub = await client.query(`SELECT 1 FROM push_subscriptions WHERE endpoint = $1 AND auth = $2`, [
            batch.endpoint,
            batch.auth,
        ]);
        if (sub.rowCount === 0) return NextResponse.json({ error: 'unknown_subscription' }, { status: 404 });

        await client.query('BEGIN');
        await client.query(`DELETE FROM push_reminders WHERE endpoint = $1`, [batch.endpoint]);
        if (batch.reminders.length) {
            const values: unknown[] = [batch.endpoint];
            const rows = batch.reminders.map((r, i) => {
                values.push(r.sendAt.toISOString(), r.payload);
                return `($1, $${i * 2 + 2}, $${i * 2 + 3})`;
            });
            await client.query(`INSERT INTO push_reminders (endpoint, send_at, payload) VALUES ${rows.join(', ')}`, values);
        }
        await client.query('COMMIT');
        return NextResponse.json({ success: true, stored: batch.reminders.length });
    } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        console.error('Reminders store error:', error);
        return NextResponse.json({ error: 'Database error' }, { status: 500 });
    } finally {
        client.release();
    }
}

export async function DELETE(req: NextRequest) {
    let body: { endpoint?: unknown; auth?: unknown };
    try {
        body = await req.json();
    } catch {
        return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }
    if (typeof body.endpoint !== 'string' || typeof body.auth !== 'string') {
        return NextResponse.json({ error: 'invalid_body' }, { status: 400 });
    }
    try {
        await getDbPool().query(
            `DELETE FROM push_reminders r USING push_subscriptions s
             WHERE r.endpoint = s.endpoint AND s.endpoint = $1 AND s.auth = $2`,
            [body.endpoint, body.auth],
        );
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Reminders delete error:', error);
        return NextResponse.json({ error: 'Database error' }, { status: 500 });
    }
}
