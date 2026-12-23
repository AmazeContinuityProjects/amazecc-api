import { NextResponse } from "@/hono/next-compat";
import { verifyAmazeSession } from "@/lib/amazeId";
import { clubUnauthorized, clubUnlinked, fetchClubRoles } from "@/lib/clubAuth";

/** The clubs the caller represents. Linked but in no club is an empty list, not an error. */
export async function GET(req: Request) {
  const identity = await verifyAmazeSession(req);
  if (!identity) return clubUnauthorized();
  if (!identity.vtopRegNo) return clubUnlinked();
  try {
    const clubs = await fetchClubRoles(identity.vtopRegNo);
    return NextResponse.json({
      success: true,
      linked: true,
      vtopRegNo: identity.vtopRegNo,
      clubs,
      isSuperRep: clubs.some((c) => c.role === "super-club-rep"),
    });
  } catch (error) {
    console.error("Failed to fetch club roles:", error);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
