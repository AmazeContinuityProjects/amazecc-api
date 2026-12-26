import type { NextRequest } from "@/hono/next-compat";
import { libraryAccount, readLogin } from "@/lib/koha";
import { kohaRoute } from "@/lib/kohaRoute";

/**
 * @openapi
 * /api/koha/patron:
 *   post:
 *     tags:
 *       - Library
 *     summary: Signs in to VIT's library and reads the account
 *     description: "Body {card, password}. The password is not stored."
 *     responses:
 *       200:
 *         description: "{success, info, loans, pages}"
 *       400:
 *         description: Bad Request
 *       401:
 *         description: Wrong card number or password
 *       429:
 *         description: Too many requests
 *       502:
 *         description: VIT's library site is not answering
 */
export function POST(req: NextRequest) {
  return kohaRoute(req, "patron", 60, async () => libraryAccount(readLogin(await req.json().catch(() => null))));
}
