import { NextResponse } from "@/hono/next-compat";
import { getClientIp, checkRateLimit, rateLimitResponse } from "@/lib/rateLimit";
import { getDbErrorStatus, getDbErrorMessage } from "@/lib/db";
import { statsForClasses } from "@/lib/marksStats";

/**
 * @openapi
 * /api/marks/stats:
 *   post:
 *     tags:
 *       - Marks
 *     summary: Public cohort statistics for any class ids
 *     description: >
 *       Aggregate cohort statistics are public: any caller may request any class
 *       ids. No VTOP credentials or enrollment check are required. Intended to be
 *       served through cache.amazecc.com with a 3-hour freshness window.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [cookies, authorizedID, csrf, classIds]
 *             properties:
 *               cookies:
 *                 type: string
 *               authorizedID:
 *                 type: string
 *               csrf:
 *                 type: string
 *               classIds:
 *                 type: array
 *                 description: >
 *                   Class ids to resolve. Verified against enrollment, never trusted.
 *                 items:
 *                   type: string
 *     responses:
 *       200:
 *         description: Statistics keyed by class id
 *       400:
 *         description: Missing credentials
 *       401:
 *         description: VTOP session expired, or marks could not be read
 *       429:
 *         description: Rate limited
 *       503:
 *         description: Database unavailable
 */

function fail(status: number, error: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ success: false, error, ...extra }, { status });
}

export async function POST(req: Request) {
  const ip = getClientIp(req);
  const rl = checkRateLimit(`marks-stats:${ip}`, 60, 60_000);
  if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs);

  // Public aggregate read: no VTOP credentials required. Any caller may read any class.
  const { classIds } = (await req.json().catch(() => ({}))) as { classIds?: string[] };

  try {
    if (!Array.isArray(classIds) || classIds.length === 0) {
      return fail(400, "no_classes", {
        detail: "classIds must be a non-empty array",
      });
    }
    if (classIds.length > 100) {
      return fail(400, "too_many_classes", {
        detail: "At most 100 classes per request",
      });
    }
    const requested = classIds.filter(
      (id): id is string => typeof id === "string" && id.length > 0 && id.length <= 64
    );
    if (requested.length === 0) {
      return fail(400, "no_valid_classes", { detail: "No usable class ids" });
    }

    const stats = await statsForClasses(requested);

    const withData = Object.values(stats).filter(
      (s) => s && (s.count ?? 0) > 0
    ).length;
    console.log(`marks/stats: requested ${requested.length}, ${withData} with data`);

    return NextResponse.json({ success: true, stats });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    if (/\b401\b|unauthor|\bsession\b|invalid\s*csrf/i.test(message)) {
      return fail(401, "vtop_session_expired", { detail: message });
    }
    // A missing table is a first-run condition, not a fault; report it as such so the
    // client renders an empty cohort rather than an error.
    if (/relation "[^"]+" does not exist/i.test(message)) {
      return NextResponse.json({ success: true, stats: {} });
    }
    console.error("marks/stats error:", message);
    return fail(getDbErrorStatus(err), "stats_read_failed", {
      detail: getDbErrorMessage(err),
    });
  }
}

/** Kept so a stale client that still GETs gets a pointed error rather than a 405. */
export async function GET() {
  return NextResponse.json(
    {
      success: false,
      error: "method_not_allowed",
      detail:
        "This endpoint requires POST with the caller's VTOP session so that credentials are attached and the class set cannot be chosen by the caller.",
    },
    { status: 405, headers: { Allow: "POST" } }
  );
}