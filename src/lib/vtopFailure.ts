/**
 * What to tell a student when a VTOP page could not be read.
 *
 * VTOP answers 404 (sometimes 401 or 403) on every page once a session is
 * unknown to it, and some failures arrive as a normal 200 holding the sign-in
 * page or nothing at all. Left alone, those parse as "no bus" or "no dues".
 */
export class VtopPageError extends Error {
  constructor(readonly reason: "expired" | "unreadable") {
    super(`VTOP page ${reason}`);
    this.name = "VtopPageError";
  }
}

export interface VtopFailure {
  status: number;
  code: "vtop_session_expired" | "vtop_unavailable" | "vtop_page_unavailable" | "server_error";
  error: string;
}

const REFUSED = new Set([401, 403, 404]);

/** The page's HTML, or a VtopPageError when VTOP sent something else. */
export function requireVtopPage(data: unknown): string {
  if (typeof data !== "string" || !data.trim()) throw new VtopPageError("unreadable");
  if (/captchaStr|vtopLoginForm/i.test(data)) throw new VtopPageError("expired");
  if (/Unidentified OS or Browser/i.test(data)) throw new VtopPageError("unreadable");
  return data;
}

/**
 * `sessionWorks`: another page opened with the same session, so a refusal here
 * is about this one page and not about the student's sign-in.
 */
export function describeVtopFailure(err: unknown, { sessionWorks = false } = {}): VtopFailure {
  const e = err as { isAxiosError?: boolean; response?: { status?: number } } | null;
  const refused = REFUSED.has(e?.response?.status ?? 0) || (err instanceof VtopPageError && err.reason === "expired");
  if (refused && !sessionWorks) {
    return {
      status: 401,
      code: "vtop_session_expired",
      error: "Your VTOP session has expired. Please sign in again.",
    };
  }
  if (refused || err instanceof VtopPageError) {
    return {
      status: 502,
      code: "vtop_page_unavailable",
      error: "VTOP didn't show this page. Try again in a few minutes.",
    };
  }
  if (e?.isAxiosError || (err instanceof Error && /VTOP/.test(err.message))) {
    return {
      status: 502,
      code: "vtop_unavailable",
      error: "VTOP isn't answering right now. Try again in a few minutes.",
    };
  }
  return { status: 500, code: "server_error", error: "Something went wrong on our side. Please try again." };
}
