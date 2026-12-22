import { NextResponse } from "@/hono/next-compat";
import { fetchAllGradesHistory } from "@/lib/grades/fetchAllGradesHistory";

/**
 * Grade history for every semester, keyed by semester id.
 *
 * /api/grades returns the same history merged into its CGPA summary; the app's
 * All Grades page reads this plainer shape.
 */
export async function POST(req: Request) {
  const { cookies, authorizedID, csrf } = await req.json().catch(() => ({}));
  const cookieHeader = Array.isArray(cookies) ? cookies.join("; ") : cookies;

  if (!cookieHeader || !authorizedID || !csrf) {
    return NextResponse.json({ error: "Missing cookies, csrf or authorizedID" }, { status: 400 });
  }

  try {
    let failed = 0;
    const grades = await fetchAllGradesHistory({
      cookieHeader,
      authorizedID: String(authorizedID),
      csrf: String(csrf),
      onSemesterError: () => failed++,
    });

    // Nothing readable and VTOP errors: an empty success would replace the
    // grades the app already has saved.
    if (failed > 0 && Object.values(grades).every((semester) => semester === null)) {
      return NextResponse.json({ error: "VTOP did not return any grades" }, { status: 502 });
    }
    return NextResponse.json({ grades });
  } catch (err: unknown) {
    console.error("all-grades error:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
