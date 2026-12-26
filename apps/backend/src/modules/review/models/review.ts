import { model } from "@medusajs/framework/utils"

/**
 * A product review. Real rows in Postgres — no in-memory fixtures.
 *
 * `status` lets moderation hide a review without deleting it, and `verified_purchase` is set by the
 * service when the reviewer's email matches an order that actually contains the product.
 */
const Review = model.define("review", {
  id: model.id().primaryKey(),
  product_id: model.text(),
  customer_name: model.text(),
  customer_email: model.text().nullable(),
  rating: model.number(),
  title: model.text().nullable(),
  body: model.text().nullable(),
  verified_purchase: model.boolean().default(false),
  status: model.text().default("published"),
})

export default Review
