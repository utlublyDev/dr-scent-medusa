import { ExecArgs } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import {
  createServiceZonesWorkflow,
  createShippingOptionsWorkflow,
} from "@medusajs/medusa/core-flows"

/**
 * One-time repair: only the UAE had a service zone, so five of the six GCC markets answered
 * `GET /store/shipping-options?cart_id=…` with an empty list and checkout died with
 * "No shipping option available for this cart's market".
 *
 * This script mirrors the working UAE setup for every other region by country: a service zone in
 * the existing fulfilment set (geo-scoped to that country) plus a flat Standard Delivery option
 * priced in that market's own currency. Idempotent — anything that already exists is skipped.
 *
 * Run:  npx medusa exec ./src/scripts/setup-region-shipping.ts
 */
const FULFILLMENT_SET_ID = "fuset_01MAS4BDS7MD0G6SS4KEXEF0XA" // "European Warehouse delivery"
const SHIPPING_PROFILE_ID = "sp_01MAS4BDNMSQ7T1P9P2JQA774P" // "Default Shipping Profile"
const SHIPPING_OPTION_TYPE_ID = "sotype_01MAS5VW6MN5W0T5JGJ8ARHCJ3"
const PROVIDER_ID = "manual_manual"

/** Flat delivery fee per market, in that market's own currency (major units). */
const MARKETS = [
  { country: "Bahrain", iso: "bh", currency: "bhd", amount: 2.5 },
  { country: "Kuwait", iso: "kw", currency: "kwd", amount: 2 },
  { country: "Oman", iso: "om", currency: "omr", amount: 2.5 },
  { country: "Qatar", iso: "qa", currency: "qar", amount: 25 },
  { country: "Saudi Arabia", iso: "sa", currency: "sar", amount: 25 },
]

export default async function setupRegionShipping({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: zones } = await query.graph({
    entity: "service_zone",
    fields: ["id", "name", "fulfillment_set_id", "geo_zones.country_code", "shipping_options.id"],
  })

  const covered = new Set<string>()
  for (const zone of zones as unknown as {
    geo_zones?: { country_code?: string }[]
    shipping_options?: { id: string }[]
  }[]) {
    if (!zone.shipping_options?.length) continue
    for (const geo of zone.geo_zones ?? []) if (geo.country_code) covered.add(geo.country_code.toLowerCase())
  }

  for (const market of MARKETS) {
    if (covered.has(market.iso)) {
      logger.info(`✓ ${market.country} already has a service zone with shipping options — skipped`)
      continue
    }

    const { result: zoneResult } = await createServiceZonesWorkflow(container).run({
      input: {
        data: [
          {
            name: `${market.country} delivery`,
            fulfillment_set_id: FULFILLMENT_SET_ID,
            geo_zones: [{ type: "country", country_code: market.iso }],
          },
        ],
      },
    })
    const zoneId = zoneResult[0].id

    await createShippingOptionsWorkflow(container).run({
      input: [
        {
          name: `Standard Delivery — ${market.country}`,
          service_zone_id: zoneId,
          shipping_profile_id: SHIPPING_PROFILE_ID,
          provider_id: PROVIDER_ID,
          price_type: "flat",
          shipping_option_type_id: SHIPPING_OPTION_TYPE_ID,
          prices: [{ currency_code: market.currency, amount: market.amount }],
          rules: [
            { attribute: "enabled_in_store", value: "true", operator: "eq" },
            { attribute: "is_return", value: "false", operator: "eq" },
          ],
        },
      ],
    })

    logger.info(
      `+ ${market.country}: zone ${zoneId}, Standard Delivery ${market.amount} ${market.currency.toUpperCase()}`
    )
  }

  const { data: after } = await query.graph({
    entity: "service_zone",
    fields: ["name", "geo_zones.country_code", "shipping_options.name"],
  })
  for (const z of after as unknown as {
    name: string
    geo_zones?: { country_code?: string }[]
    shipping_options?: { name: string }[]
  }[]) {
    logger.info(
      `${z.name} [${(z.geo_zones ?? []).map((g) => g.country_code).join(",")}] -> ${(
        z.shipping_options ?? []
      )
        .map((o) => o.name)
        .join(", ") || "no options"}`
    )
  }
}
