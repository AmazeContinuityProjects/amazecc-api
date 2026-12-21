import { NextResponse } from "@/hono/next-compat";

export async function GET() {
    return NextResponse.json({ status: "ok" }, { status: 200 });
}
