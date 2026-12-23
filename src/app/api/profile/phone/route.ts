import { NextResponse } from "@/hono/next-compat";
import { requireLinkedRegNo } from "@/lib/cabshareAuth";
import { getDbPool } from "@/lib/db";

/** Ten-digit Indian mobile number, with or without +91 or a leading 0. */
function cleanPhone(value: string): string | null {
  const digits = value.replace(/\D/g, "").replace(/^(?:91|0)(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

/** Set the caller's cab-share phone number. `null` or "" clears it. */
export async function PATCH(req: Request) {
  const reg = await requireLinkedRegNo(req);
  if (reg instanceof NextResponse) return reg;

  const { phone_number } = (await req.json().catch(() => ({}))) as { phone_number?: unknown };
  const phone = phone_number === null || phone_number === "" ? "" : typeof phone_number === "string" ? cleanPhone(phone_number) : null;
  if (phone === null) {
    return NextResponse.json(
      { success: false, error: "invalid_phone_number", detail: { detail: "Enter a 10-digit Indian mobile number" } },
      { status: 400 }
    );
  }
  try {
    await getDbPool().query(
      `INSERT INTO cabshare_users (name, phone_number, reg_number)
       VALUES ($1, $2, $1)
       ON CONFLICT (reg_number) DO UPDATE SET phone_number = EXCLUDED.phone_number, updated_at = NOW()`,
      [reg, phone]
    );
    return NextResponse.json({ success: true, phone_number: phone || null });
  } catch (error) {
    console.error("Phone update failed:", error);
    return NextResponse.json({ success: false, error: "Internal server error" }, { status: 500 });
  }
}
