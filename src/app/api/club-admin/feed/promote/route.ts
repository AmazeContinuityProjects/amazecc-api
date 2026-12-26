import { NextResponse } from "@/hono/next-compat";
import { getDbPool } from '@/lib/db';
import { migrateLegacyPromotions } from '@/lib/promoteHash';
import { checkRateLimit, rateLimitResponse, getClientIp } from '@/lib/rateLimit';
import { identifyCaller, readBody } from '@/lib/socialCaller';

export const dynamic = 'force-dynamic';

const REFUSALS: Record<number, string> = {
  400: 'Sign in to like posts.',
  401: 'Your sign-in has expired. Sign in again to like posts.',
};

/**
 * Likes or unlikes a post for the signed-in student. Who that is comes from
 * their Amaze ID or VTOP session. A `vtop_id` in the body is ignored: trusting
 * it let anyone like, or remove a like, in another student's name.
 */
export async function POST(req: Request) {
  const rl = checkRateLimit(`promote:${getClientIp(req)}`, 30, 60000);
  if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs);

  try {
    const body = await readBody(req);
    const { post_id } = body;
    if (!post_id || !['string', 'number'].includes(typeof post_id)) {
      return NextResponse.json({ success: false, error: 'post_id is required' }, { status: 400 });
    }

    const who = await identifyCaller(body, req);
    if (!who.ok) {
      return NextResponse.json(
        {
          success: false,
          error: REFUSALS[who.status] ?? "VTOP isn't answering right now. Try again in a few minutes.",
          code: who.error,
        },
        { status: who.status === 400 ? 401 : who.status }
      );
    }

    const pool = getDbPool();
    const user_hash = await migrateLegacyPromotions(pool, who.caller.regNo);

    // Toggle: take the like back if there is one, otherwise add it.
    const removed = await pool.query(
      'DELETE FROM post_promotions WHERE post_id = $1 AND user_hash = $2',
      [post_id, user_hash]
    );
    if (removed.rowCount) return NextResponse.json({ success: true, promoted: false });

    // Two quick taps must not count twice.
    await pool.query(
      'INSERT INTO post_promotions (post_id, user_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [post_id, user_hash]
    );
    return NextResponse.json({ success: true, promoted: true });
  } catch (error) {
    console.error('Failed to promote post:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
