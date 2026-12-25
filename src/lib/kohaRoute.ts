import { NextResponse } from "@/hono/next-compat";
import { KohaError } from "./koha";
import { checkRateLimit, getClientIp, isOverLimit, rateLimitResponse } from "./rateLimit";

const WRONG_LOGINS = 20;
const WRONG_WINDOW_MS = 10 * 60_000;

/** Shared by the library routes: a limit per address, and errors in plain words. */
export async function kohaRoute(req: Request, name: string, perMinute: number, run: () => Promise<object>) {
  const ip = getClientIp(req);
  const rate = checkRateLimit(`koha-${name}:${ip}`, perMinute, 60_000);
  if (!rate.allowed) return rateLimitResponse(rate.retryAfterMs);
  // Stops password guessing through us; a whole hostel can share one address.
  const wrongKey = `koha-wrong:${ip}`;
  if (name !== "detail" && isOverLimit(wrongKey, WRONG_LOGINS, WRONG_WINDOW_MS)) {
    return rateLimitResponse(WRONG_WINDOW_MS);
  }
  try {
    return NextResponse.json({ success: true, ...(await run()) });
  } catch (error) {
    if (error instanceof KohaError) {
      if (error.status === 401) checkRateLimit(wrongKey, WRONG_LOGINS, WRONG_WINDOW_MS);
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    // Never the message: it could name the student.
    console.error(`[koha] ${name} failed:`, (error as { code?: string }).code ?? (error as Error).name);
    return NextResponse.json(
      { success: false, error: "VIT's library site is not answering. Try again later." },
      { status: 502 },
    );
  }
}
