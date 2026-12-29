import { NextResponse } from "@/hono/next-compat";
import VTOPClient, { vtopLastAnswerAt } from "@/lib/clients/VTOPClient";

/** One answer is shared by everyone for this long, so the status page cannot flood VTOP. */
const KEEP_MS = 30_000;
const TIMEOUT_MS = 8_000;

let askedAt = 0;
let failed = false;
let asking: Promise<void> | null = null;

const answeredLately = () => Date.now() - (vtopLastAnswerAt() ?? 0) < KEEP_MS;

/** Two tries: one can fail on a brief wobble. The client notes any answer. */
async function ask(): Promise<void> {
  for (let attempt = 0; attempt < 2 && !answeredLately(); attempt += 1) {
    try {
      await VTOPClient().get("/vtop/open/page", { timeout: TIMEOUT_MS });
    } catch {
      /* a refusal is an answer too, and the client has noted it */
    }
  }
  failed = !answeredLately();
  askedAt = Date.now();
}

/**
 * @openapi
 * /api/status/vtop:
 *   get:
 *     tags:
 *       - Status
 *     summary: Whether this server can reach VTOP
 *     description: "Syncing runs here, so this is the view that counts. Students' own syncs usually answer it without an extra request."
 *     responses:
 *       200:
 *         description: "`{ vtop: 'up' | 'down', lastAnswer }`: lastAnswer is a time, or null when unknown since a restart"
 */
export async function GET() {
  if (!answeredLately() && Date.now() - askedAt >= KEEP_MS) {
    asking ??= ask().finally(() => {
      asking = null;
    });
    await asking;
  }
  const last = vtopLastAnswerAt();
  const up = answeredLately() || !failed;
  return NextResponse.json({ vtop: up ? "up" : "down", lastAnswer: last ? new Date(last).toISOString() : null });
}
