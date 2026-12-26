import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { Modules, ContainerRegistrationKeys } from "@medusajs/framework/utils"

/**
 * GET /store/variants/:id/availability
 *
 * Real per-location stock for a variant:
 *   available = stocked - reserved   (never negative)
 *
 * Resolution path: variant -> inventory item (by the variant's own SKU, which is what the inventory
 * module keys on) -> inventory levels -> stock locations. Falls back to the variant/inventory link
 * when SKUs were customised, and reports `tracked: false` when the variant simply is not stock-tracked
 * rather than inventing a number.
 *
 * `pickup: true` marks a customer-facing store (click & collect), not a warehouse.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const variantId = req.params.id
  const inventory = req.scope.resolve(Modules.INVENTORY)
  const stockLocation = req.scope.resolve(Modules.STOCK_LOCATION)
  const product = req.scope.resolve(Modules.PRODUCT)
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)

  const [variants] = await product.listAndCountProductVariants({ id: variantId }, { take: 1 })
  const variant = variants[0] as any
  if (!variant) {
    return res.status(404).json({ type: "not_found", message: `variant ${variantId} not found` })
  }

  // 1) by SKU (the inventory module's own key)
  let itemIds: string[] = []
  if (variant.sku) {
    const items = await inventory.listInventoryItems({ sku: variant.sku })
    itemIds = items.map((i) => i.id)
  }

  // 2) fallback: the variant <-> inventory item link
  if (!itemIds.length) {
    try {
      const { data } = await query.graph({
        entity: "variant",
        fields: ["id", "inventory_items.inventory_item_id"],
        filters: { id: variantId },
      })
      itemIds = (data?.[0]?.inventory_items ?? [])
        .map((l: any) => l.inventory_item_id ?? l.inventory_item?.id)
        .filter(Boolean)
    } catch {
      itemIds = []
    }
  }

  if (!itemIds.length) {
    return res.json({ variant_id: variantId, tracked: false, locations: [] })
  }

  const levels = await inventory.listInventoryLevels({ inventory_item_id: itemIds })
  const locationIds = [...new Set(levels.map((l) => l.location_id))]
  if (!locationIds.length) {
    return res.json({ variant_id: variantId, tracked: true, total_available: 0, locations: [] })
  }

  const locations = await stockLocation.listStockLocations({ id: locationIds })

  const byLocation = locations.map((loc: any) => {
    const mine = levels.filter((l) => l.location_id === loc.id)
    const stocked = mine.reduce((s, l) => s + Number(l.stocked_quantity ?? 0), 0)
    const reserved = mine.reduce((s, l) => s + Number(l.reserved_quantity ?? 0), 0)
    return {
      id: loc.id,
      name: loc.name,
      city: loc.address?.city ?? null,
      country: loc.address?.country_code ?? null,
      stocked,
      reserved,
      available: Math.max(0, stocked - reserved),
      pickup: /store|mall|boutique|showroom/i.test(loc.name ?? ""),
    }
  })

  res.json({
    variant_id: variantId,
    tracked: true,
    total_available: byLocation.reduce((s, l) => s + l.available, 0),
    locations: byLocation.sort((a, b) => b.available - a.available),
  })
}
