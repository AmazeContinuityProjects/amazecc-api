import { NextResponse } from "@/hono/next-compat";
import { getDbErrorMessage, getDbErrorStatus } from "@/lib/db";
import { statsForClasses } from "@/lib/marksStats";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rateLimit";

/**
 * Class statistics at the address the retired Hono worker used.
 *
 *   { classIds }                          -> { success, stats: { [classId]: ... } }
 *   { classId, scope?, assessmentKey? }   -> { success, classId, stats }
 *
 * The worker also returned classmates' names and register numbers here without
 * any sign-in. That is left out on purpose: only aggregates are public.
 */
const EMPTY = { count: 0, mean: 0, sd: 0 };

function fail(status: number, error: string, detail: string) {
  return NextResponse.json({ success: false, error, detail }, { status });
}

const isClassId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 64;

export async function POST(req: Request) {
  const rl = checkRateLimit(`curves:${getClientIp(req)}`, 60, 60_000);
  if (!rl.allowed) return rateLimitResponse(rl.retryAfterMs);

  const { classIds, classId, scope = "overall", assessmentKey, semesterId } = await req.json().catch(() => ({}));

  try {
    if (classIds !== undefined) {
      if (!Array.isArray(classIds) || classIds.length > 100) {
        return fail(400, "invalid_classIds", "classIds must be an array containing at most 100 class ids");
      }
      const requested = [...new Set(classIds.filter(isClassId))];
      if (requested.length === 0) return fail(400, "no_valid_classIds", "No usable class ids were provided");

      const found = await statsForClasses(requested);
      const stats = Object.fromEntries(requested.map((id) => [id, found[id] ?? { ...EMPTY, assessments: {} }]));
      return NextResponse.json({ success: true, stats });
    }

    if (!isClassId(classId)) return fail(400, "missing_classId", "classId is required");
    if (scope === "assessment" && !assessmentKey) {
      return fail(400, "missing_assessmentKey", "assessmentKey is required when scope is 'assessment'");
    }

    const cohort = (await statsForClasses([classId]))[classId];
    const picked = scope === "assessment" ? cohort?.assessments[assessmentKey] : cohort;
    const { count, mean, sd } = picked ?? EMPTY;
    return NextResponse.json({ success: true, classId, semesterId: semesterId || null, stats: { count, mean, sd } });
  } catch (err: unknown) {
    return fail(getDbErrorStatus(err), "curves_read_failed", getDbErrorMessage(err));
  }
}
