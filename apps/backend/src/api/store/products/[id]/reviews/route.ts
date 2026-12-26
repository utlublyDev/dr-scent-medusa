import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules } from "@medusajs/framework/utils"
import { REVIEW_MODULE } from "../../../../../modules/review"
import ReviewModuleService from "../../../../../modules/review/service"

/**
 * GET  /store/products/:id/reviews  -> published reviews + rating summary
 * POST /store/products/:id/reviews  -> create a review for this product
 *
 * A review is marked `verified_purchase` only when a real order exists for that email that contains
 * the product — checked against the order module, not assumed.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const productId = req.params.id
  const reviews = req.scope.resolve<ReviewModuleService>(REVIEW_MODULE)
  const [rows, summary] = await Promise.all([
    reviews.listReviews({ product_id: productId, status: "published" }, { order: { created_at: "DESC" }, take: 50 }),
    reviews.summary(productId),
  ])
  res.json({ reviews: rows, summary })
}

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const productId = req.params.id
  const body = (req.body ?? {}) as {
    customer_name?: string
    customer_email?: string
    rating?: number
    title?: string
    body?: string
  }

  const name = (body.customer_name ?? "").trim()
  const rating = Math.round(Number(body.rating))
  if (!name) return res.status(400).json({ type: "invalid_data", message: "customer_name is required" })
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ type: "invalid_data", message: "rating must be 1..5" })
  }

  const service = req.scope.resolve<ReviewModuleService>(REVIEW_MODULE)

  // verified_purchase: does an order for this email contain this product?
  let verified = false
  const email = (body.customer_email ?? "").trim().toLowerCase()
  if (email) {
    try {
      const orderService = req.scope.resolve(Modules.ORDER)
      const orders = await orderService.listOrders({ email } as any, { take: 50, relations: ["items"] })
      verified = orders.some((o: any) => (o.items ?? []).some((i: any) => i.product_id === productId))
    } catch {
      verified = false
    }
  }

  const review = await service.createReviews({
    product_id: productId,
    customer_name: name,
    customer_email: email || null,
    rating,
    title: (body.title ?? "").trim() || null,
    body: (body.body ?? "").trim() || null,
    verified_purchase: verified,
    status: "published",
  } as any)

  res.status(201).json({ review })
}
