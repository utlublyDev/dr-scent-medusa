import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { REVIEW_MODULE } from "../../../modules/review"
import ReviewModuleService from "../../../modules/review/service"

/**
 * GET /store/reviews
 * Catalogue-wide social proof: average across every published review plus the most recent ones.
 * Backs the "Rated by the Gulf" band and the home page review strip.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const reviews = req.scope.resolve<ReviewModuleService>(REVIEW_MODULE)
  const rows = await reviews.listReviews({ status: "published" }, { take: 2000, order: { created_at: "DESC" } })

  const count = rows.length
  const average = count
    ? Math.round((rows.reduce((s, r) => s + Number(r.rating), 0) / count) * 10) / 10
    : 0

  // per-product aggregate so listing pages need exactly one request for all star ratings
  const byProduct: Record<string, { count: number; average: number }> = {}
  for (const r of rows) {
    const k = r.product_id
    byProduct[k] = byProduct[k] ?? { count: 0, average: 0 }
    byProduct[k].count += 1
    byProduct[k].average += Number(r.rating)
  }
  for (const k of Object.keys(byProduct)) {
    byProduct[k].average = Math.round((byProduct[k].average / byProduct[k].count) * 10) / 10
  }

  res.json({
    summary: { count, average },
    by_product: byProduct,
    latest: rows.slice(0, 6),
  })
}
