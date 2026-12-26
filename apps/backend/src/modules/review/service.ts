import { MedusaService } from "@medusajs/framework/utils"
import Review from "./models/review"

class ReviewModuleService extends MedusaService({ Review }) {
  /** Aggregated rating for a product: average, count and 1..5 histogram. */
  async summary(productId: string) {
    const rows = await this.listReviews({ product_id: productId, status: "published" }, { take: 1000 })
    const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
    let total = 0
    for (const r of rows) {
      const stars = Math.max(1, Math.min(5, Math.round(Number(r.rating))))
      distribution[stars] = (distribution[stars] ?? 0) + 1
      total += stars
    }
    return {
      count: rows.length,
      average: rows.length ? Math.round((total / rows.length) * 10) / 10 : 0,
      distribution,
    }
  }
}

export default ReviewModuleService
