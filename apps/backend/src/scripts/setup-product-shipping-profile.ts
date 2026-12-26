import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { updateProductsWorkflow } from "@medusajs/medusa/core-flows"

/**
 * Second half of the checkout repair: 61 of the 66 imported catalogue products were never linked to
 * a shipping profile, so completing an order failed with
 * "The cart items require shipping profiles that are not satisfied" even after the market had a
 * shipping option. Every product now points at the store's default profile, which is what the
 * shipping options are scoped to.
 *
 * Run:  npx medusa exec ./src/scripts/setup-product-shipping-profile.ts
 */
const DEFAULT_SHIPPING_PROFILE_ID = "sp_01MAS4BDNMSQ7T1P9P2JQA774P"

export default async function setupProductShippingProfile({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: products } = await query.graph({
    entity: "product",
    fields: ["id", "title", "shipping_profile.id"],
  })

  const missing = (products as unknown as { id: string; title: string; shipping_profile?: { id?: string } }[])
    .filter((p) => !p.shipping_profile?.id)

  logger.info(`${products.length} products, ${missing.length} without a shipping profile`)
  if (!missing.length) return

  const { result } = await updateProductsWorkflow(container).run({
    input: {
      products: missing.map((p) => ({ id: p.id, shipping_profile_id: DEFAULT_SHIPPING_PROFILE_ID })),
    },
  })

  logger.info(`linked ${result.length} products to ${DEFAULT_SHIPPING_PROFILE_ID}`)

  const { data: after } = await query.graph({ entity: "product", fields: ["id", "shipping_profile.id"] })
  const still = (after as unknown as { shipping_profile?: { id?: string } }[]).filter(
    (p) => !p.shipping_profile?.id
  ).length
  logger.info(still === 0 ? "✓ every product now has a shipping profile" : `✗ ${still} still unlinked`)
}
