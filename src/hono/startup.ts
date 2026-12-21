/**
 * Startup checks, ported from src/instrumentation.ts.
 *
 * Runs once when the server process initialises. Everything else in this repo
 * fails lazily on purpose; a missing SOCIAL_GRANT_SECRET_KEY is cheap to check
 * and would otherwise surface much later as an unreadable-peer error.
 */
export async function runStartupChecks(): Promise<void> {
  const { assertGrantSecretConfigured } = await import("../lib/socialGrantSecret");

  try {
    assertGrantSecretConfigured();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(
      `\n[fatal] Invalid social-timetable configuration: ${message}\n` +
        `        The server will start, but /api/social/* will fail until this is fixed.\n`
    );
  }

  if (process.env.ADMIN_SECRET && process.env.ID_SALT && process.env.ADMIN_SECRET === process.env.ID_SALT) {
    console.warn(
      "\n[warn] ADMIN_SECRET and ID_SALT are set to the same value. The admin/club " +
        "token signing key and the student-identity salt must be independent; rotate " +
        "both and give them distinct values.\n"
    );
  }
}
