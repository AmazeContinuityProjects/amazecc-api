import type { NextRequest } from "@/hono/next-compat";
import { readLogin, searchBooks } from "@/lib/koha";
import { kohaRoute } from "@/lib/kohaRoute";

/**
 * @openapi
 * /api/koha/search:
 *   post:
 *     tags:
 *       - Library
 *     summary: Searches VIT's library catalogue
 *     description: "Body {card, password, q, idx?, offset?, count?}. VIT shows the catalogue only to signed-in students. idx is kw, ti, au, su or nb."
 *     responses:
 *       200:
 *         description: "{success, books, total}"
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
  return kohaRoute(req, "search", 240, async () => {
    const body = await req.json().catch(() => null);
    return searchBooks(readLogin(body), body);
  });
}
