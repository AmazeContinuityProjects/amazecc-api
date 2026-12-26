import type { NextRequest } from "@/hono/next-compat";
import { bookDetail } from "@/lib/koha";
import { kohaRoute } from "@/lib/kohaRoute";

/**
 * @openapi
 * /api/koha/detail:
 *   get:
 *     tags:
 *       - Library
 *     summary: One book and its copies
 *     description: "Query biblionumber. Public, no login."
 *     responses:
 *       200:
 *         description: "{success, book}"
 *       400:
 *         description: Bad Request
 *       429:
 *         description: Too many requests
 *       502:
 *         description: VIT's library site is not answering
 */
export function GET(req: NextRequest) {
  return kohaRoute(req, "detail", 240, async () => ({
    book: await bookDetail(new URL(req.url).searchParams.get("biblionumber") ?? ""),
  }));
}
