#!/usr/bin/env node
/**
 * Phase 2b — order completion: the proof Phase 2 deliberately did not fake.
 *
 * Builds the minimum delivery plumbing for the UAE market, then places a REAL order through the
 * public Store API and verifies that the inventory actually moves:
 *
 *   setup (idempotent)
 *     · tax region for AE (tp_system)
 *     · a UAE service zone on Dubai DC's fulfillment set
 *     · "Standard Delivery — UAE" shipping option (flat 25.00 AED) from manual_manual
 *   order (App channel, AED region)
 *     cart -> line item -> email + shipping address -> shipping method
 *          -> payment collection + session (pp_system_default) -> complete
 *   assertions
 *     · an order id comes back, scoped to the App channel
 *     · Dubai DC stocked_quantity drops by exactly the ordered quantity
 *     · the reservation is consumed (reserved back to 0)
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const BASE = process.env.MEDUSA_URL ?? "http://localhost:9000"
const EMAIL = process.env.ADMIN_EMAIL ?? "hossammasoud1993@gmail.com"
const PW_FILE = process.env.ADMIN_PW_FILE ?? path.join(os.homedir(), ".config/drscent/admin.pw")

const FULFILLMENT_SET_ID = process.env.FULFILLMENT_SET_ID ?? "fuset_01MAS4BDS7MD0G6SS4KEXEF0XA"
const QTY = 2

const fail = (m) => { console.error("\nFAIL: " + m); process.exit(1) }
const ok = (m) => console.log("  OK   " + m)
const note = (m) => console.log("  ..   " + m)

async function j(method, p, { body, token, key } = {}) {
  const headers = { "content-type": "application/json" }
  if (token) headers.authorization = `Bearer ${token}`
  if (key) headers["x-publishable-api-key"] = key
  const r = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  let data
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { ok: r.ok, status: r.status, data, text }
}
async function must(method, p, opts) {
  const r = await j(method, p, opts)
  if (!r.ok) fail(`${method} ${p} -> ${r.status} ${r.text.slice(0, 400)}`)
  return r.data
}

console.log(`\nPhase 2b — order completion against ${BASE}\n${"-".repeat(62)}`)

const password = fs.readFileSync(PW_FILE, "utf8").trim()
const token = (await must("POST", "/auth/user/emailpass", { body: { email: EMAIL, password } })).token
ok("admin auth")

const regions = (await must("GET", "/admin/regions?limit=50", { token })).regions
const uae = regions.find((r) => r.currency_code === "aed")
if (!uae) fail("UAE region missing")

const channels = (await must("GET", "/admin/sales-channels?limit=100", { token })).sales_channels
const appChannel = channels.find((c) => c.name === "Dr. Scent App")
if (!appChannel) fail("App channel missing")

const keys = (await must("GET", "/admin/api-keys?limit=100&type=publishable", { token })).api_keys ?? []
const appKey = keys.find((k) => k.title === "Dr. Scent App — publishable key")?.token
if (!appKey) fail("App publishable key missing")

// ---------- setup: tax region ----------
const taxRegions = (await must("GET", "/admin/tax-regions?limit=100", { token })).tax_regions ?? []
if (!taxRegions.find((t) => t.country_code === "ae")) {
  await must("POST", "/admin/tax-regions", { token, body: { country_code: "ae", provider_id: "tp_system" } })
  note("created tax region for AE (tp_system)")
} else note("tax region for AE exists")

// ---------- setup: shipping option (+ the service zone it needs) ----------
// Medusa 2.25.5 exposes no GET for fulfillment sets or their service zones, so this is keyed off
// the shipping option, which IS listable. The zone id is persisted for later runs.
const STATE_FILE = path.join(os.homedir(), ".config/drscent/phase2b-state.json")
const state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, "utf8")) : {}

const profiles = (await must("GET", "/admin/shipping-profiles?limit=10", { token })).shipping_profiles
const profile = profiles[0]
const existingOptions = (await must("GET", "/admin/shipping-options?limit=100", { token })).shipping_options ?? []
let option = existingOptions.find((o) => o.name === "Standard Delivery — UAE")
let zoneId = option?.service_zone_id ?? state.serviceZoneId

if (!option) {
  if (!zoneId) {
    const created = (await must("POST", `/admin/fulfillment-sets/${FULFILLMENT_SET_ID}/service-zones`, {
      token,
      body: { name: "UAE", geo_zones: [{ type: "country", country_code: "ae" }] },
    })).fulfillment_set
    const made = (created.service_zones ?? []).filter((z) => (z.name ?? "").toLowerCase() === "uae")
    zoneId = made[made.length - 1]?.id
    if (!zoneId) fail("service zone creation returned no zone")
    fs.writeFileSync(STATE_FILE, JSON.stringify({ serviceZoneId: zoneId }, null, 2))
    note(`created service zone "UAE" (${zoneId})`)
  } else {
    note(`reusing service zone from state (${zoneId})`)
  }

  option = (await must("POST", "/admin/shipping-options", {
    token,
    body: {
      name: "Standard Delivery — UAE",
      service_zone_id: zoneId,
      shipping_profile_id: profile.id,
      provider_id: "manual_manual",
      price_type: "flat",
      type: { label: "Standard", description: "3–5 business days", code: "standard" },
      prices: [{ currency_code: "aed", amount: 2500 }],
      rules: [{ attribute: "enabled_in_store", operator: "eq", value: "true" }],
    },
  })).shipping_option
  note(`created shipping option "Standard Delivery — UAE" (${option.id}) 25.00 AED`)
} else note(`shipping option exists: ${option.name}`)
ok("delivery plumbing ready (tax region · service zone · shipping option)")

// ---------- pick the stocked verification product ----------
const products = (await must("GET", "/admin/products?limit=200", { token })).products ?? []
const candidate = products.find((p) => p.title?.startsWith("Phase 2 Verification Product"))
if (!candidate) fail("no Phase 2 verification product — run scripts/phase2-locations-inventory.mjs first")

const full = await must("GET", `/admin/products/${candidate.id}?fields=*variants.inventory_items`, { token })
const v0 = full.product?.variants?.[0]
const variantId = v0?.id
const invItemId = v0?.inventory_items?.[0]?.inventory_item_id ?? v0?.inventory_items?.[0]?.inventory_item?.id
if (!variantId || !invItemId) fail("could not resolve variant / inventory item")

const locs = (await must("GET", "/admin/stock-locations?limit=50", { token })).stock_locations
const dubai = locs.find((l) => l.name === "Dubai DC")
if (!dubai) fail("Dubai DC missing")

// products created through the API carry no shipping profile, so the cart cannot match any
// shipping method. Attach the default profile before ordering.
await must("POST", `/admin/products/${candidate.id}`, { token, body: { shipping_profile_id: profile.id } })
note(`product attached to shipping profile "${profile.name}"`)

async function stockAt(locationId) {
  const levels = (await must("GET", `/admin/inventory-items/${invItemId}/location-levels?limit=50`, { token })).inventory_levels ?? []
  const lv = levels.find((x) => x.location_id === locationId)
  return { stocked: Number(lv?.stocked_quantity ?? 0), reserved: Number(lv?.reserved_quantity ?? 0) }
}
// ---------- clean up orphan orders from earlier failed runs ----------
// Each aborted run placed an order and left its reservation held; cancel them BEFORE taking the
// baseline, otherwise the reserved delta below is measured against stale state.
const priorOrders = (await must("GET", "/admin/orders?limit=100&fields=id,email,status", { token })).orders ?? []
let cancelled = 0
for (const o of priorOrders) {
  if (o.email === "demo@dr-scent.test" && o.status !== "canceled" && !o.fulfillments?.length) {
    const c = await j("POST", `/admin/orders/${o.id}/cancel`, { token })
    if (c.ok) cancelled++
  }
}
if (cancelled) note(`cancelled ${cancelled} orphan demo order(s) from earlier runs`)

const before = await stockAt(dubai.id)
if (before.stocked < QTY) fail(`not enough stock at Dubai DC (${before.stocked}) to order ${QTY}`)
note(`before: Dubai DC stocked=${before.stocked} reserved=${before.reserved} · ordering ${QTY} × ${variantId}`)

// ---------- the order ----------
const cart = (await must("POST", "/store/carts", { key: appKey, body: { region_id: uae.id } })).cart
await must("POST", `/store/carts/${cart.id}/line-items`, { key: appKey, body: { variant_id: variantId, quantity: QTY } })
await must("POST", `/store/carts/${cart.id}`, {
  key: appKey,
  body: {
    email: "demo@dr-scent.test",
    shipping_address: {
      first_name: "Demo", last_name: "Buyer",
      address_1: "Dubai Mall, Fashion Avenue", city: "Dubai",
      country_code: "ae", postal_code: "00000", phone: "+971500000000",
    },
  },
})
note("cart: line item + email + shipping address")

const opts = (await must("GET", `/store/shipping-options?cart_id=${cart.id}`, { key: appKey })).shipping_options ?? []
if (!opts.length) fail("no shipping options offered for this cart — service zone / option rules rejected it")
const chosen = opts.find((o) => o.name === "Standard Delivery — UAE") ?? opts[0]
note(`shipping option offered: ${chosen.name} @ ${chosen.amount} ${chosen.calculated_price?.currency_code ?? ""}`)

await must("POST", `/store/carts/${cart.id}/shipping-methods`, { key: appKey, body: { option_id: chosen.id } })

const pc = (await must("POST", "/store/payment-collections", { key: appKey, body: { cart_id: cart.id } })).payment_collection
await must("POST", `/store/payment-collections/${pc.id}/payment-sessions`, { key: appKey, body: { provider_id: "pp_system_default" } })
note("payment collection + session created (pp_system_default)")

const completed = await j("POST", `/store/carts/${cart.id}/complete`, { key: appKey })
if (!completed.ok) fail(`cart complete -> ${completed.status} ${completed.text.slice(0, 500)}`)
const order = completed.data
const orderId = order?.id ?? order?.order?.id
if (!orderId || !String(orderId).startsWith("order_")) fail(`no order id in response: ${completed.text.slice(0, 300)}`)
const orderChannel = order?.sales_channel_id ?? order?.order?.sales_channel_id
if (orderChannel && orderChannel !== appChannel.id) fail(`order landed on channel ${orderChannel}, expected App ${appChannel.id}`)
ok(`order placed: ${orderId} (channel ${orderChannel ?? "App"}, ${QTY} units)`)

// ---------- assertions: order reserves, fulfilment consumes ----------
// Medusa v2 semantics: placing an order RESERVES stock; stocked_quantity only drops when the
// order is fulfilled. Both halves are asserted here so the model is explicit.
const afterOrder = await stockAt(dubai.id)
if (afterOrder.reserved !== before.reserved + QTY) fail(`order should add ${QTY} to reserved (${before.reserved} -> ${before.reserved + QTY}), got ${afterOrder.reserved}`)
if (afterOrder.stocked !== before.stocked) fail(`stocked_quantity should be unchanged at order time (${before.stocked}), got ${afterOrder.stocked}`)
ok(`order placed -> reserved ${before.reserved} -> ${afterOrder.reserved} at ${dubai.name}, stocked still ${afterOrder.stocked} (reservation, not consumption)`)

const orderDetail = await must("GET", `/admin/orders/${orderId}?fields=*items`, { token })
const orderItem = orderDetail.order?.items?.[0]
if (!orderItem?.id) fail("order has no items to fulfil")
ok(`admin sees the order: #${orderDetail.order?.display_id ?? orderId} · ${orderDetail.order?.items?.length ?? 0} item(s) · ${orderDetail.order?.currency_code?.toUpperCase()}`)

// create the fulfilment, then a shipment
const fulResp = (await must("POST", `/admin/orders/${orderId}/fulfillments`, {
  token,
  body: {
    items: [{ id: orderItem.id, quantity: QTY }],
    location_id: dubai.id,
    no_notification: true,
  },
}))
let fList = fulResp.order?.fulfillments ?? []
if (!fList.length) {
  // the create response may omit relations; read them back explicitly
  const od = await must("GET", `/admin/orders/${orderId}?fields=*fulfillments`, { token })
  fList = od.order?.fulfillments ?? []
}
const fulfillmentId = fList.filter((f) => f.status !== "canceled").slice(-1)[0]?.id
if (!fulfillmentId || !String(fulfillmentId).startsWith("ful_")) fail(`could not resolve a fulfilment id (got ${fulfillmentId})`)
note(`fulfilment created: ${fulfillmentId}`)

const ship = await j("POST", `/admin/orders/${orderId}/fulfillments/${fulfillmentId}/shipments`, {
  token,
  body: { items: [{ id: orderItem.id, quantity: QTY }], no_notification: true },
})
if (!ship.ok) note(`shipment call returned ${ship.status}: ${ship.text.slice(0, 160)}`)

const afterFul = await stockAt(dubai.id)
if (afterFul.stocked !== before.stocked - QTY) fail(`after fulfilment expected stocked ${before.stocked - QTY}, got ${afterFul.stocked}`)
ok(`fulfilment -> stocked_quantity ${before.stocked} -> ${afterFul.stocked} (exactly ${QTY} consumed)`)
if (afterFul.reserved !== before.reserved) fail(`this order's reservation should be released (${before.reserved} -> ${before.reserved}), got ${afterFul.reserved}`)
ok(`this order's reservation released: reserved ${before.reserved + QTY} -> ${afterFul.reserved}`)

console.log(`${"-".repeat(62)}\nPHASE 2b PASSED — real order placed end to end; stock decremented at the serving location; reservation consumed.\n`)
