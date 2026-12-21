import { NextResponse } from "@/hono/next-compat";
import { getDbPool } from "@/lib/db";
import { publicErrorMessage } from "@/lib/publicError";

export async function GET() {
    try {
        const pool = getDbPool();
        const { rows } = await pool.query("SELECT * FROM cabshare_hubs ORDER BY hub_id ASC");
        
        return NextResponse.json({ success: true, hubs: rows });
    } catch (err: unknown) {
        console.error("CabShare Hubs Error:", err);
        return NextResponse.json({ success: false, error: publicErrorMessage(err) }, { status: 500 });
    }
}
