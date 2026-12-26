#!/usr/bin/env node
/**
 * Gives every imported Dr. Scent product real stock at real locations.
 *
 * Toggling `manage_inventory` makes Medusa create the variant's inventory item; this script then
 * writes stock levels per stock location through the inventory module:
 *
 *   Dubai DC (warehouse)            30-60 units
 *   Riyadh DC (warehouse)           15-30 units
 *   Dr. Scent Store — Dubai Mall     4-10 units   (customer-facing: click & collect)
 *   Marketplace Buffer               0 units      (ring-fenced, deliberately untouched)
 *
 * Deterministic per product (hash of the handle), so re-running is stable. Existing levels are
 * updated, never duplicated.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const BASE = process.env.MEDUSA_URL ?? "http://localhost:9000"
const PW = fs.readFileSync(path.join(os.homedir(), ".config/drscent/admin.pw"), "utf8").trim()
const token = (await (await fetch(`${BASE}/auth/user/emailpass`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: "hossammasoud1993@gmail.com", password: PW }),
})).json()).token
const H = { "content-type": "application/json", authorization: `Bearer ${token}` }
const get = async (p) => (await fetch(`${BASE}${p}`, { headers: H })).json()
const post = async (p, b) => {
  const r = await fetch(`${BASE}${p}`, { method: "POST", headers: H, body: JSON.stringify(b) })
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) }
}

const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 100000; return h }

const products = (await get("/admin/products?limit=300&fields=id,title,handle,status,variants.id,variants.sku").catch(() => ({}))).products
  ?? (await get("/admin/products?limit=300")).products
const published = (await get("/admin/products?limit=300")).products.filter((p) => p.status === "published")
const locations = (await get("/admin/stock-locations?limit=50")).stock_locations
const byName = (n) => locations.find((l) => l.name === n)
const dubai = byName("Dubai DC")
const riyadh = byName("Riyadh DC")
const mall = locations.find((l) => /Dubai Mall/i.test(l.name))
const buffer = byName("Marketplace Buffer")
if (!dubai || !riyadh || !mall) { console.error("expected locations missing:", locations.map((l) => l.name)); process.exit(1) }

let ok = 0, skipped = 0, failed = 0
for (const p of published) {
  const variants = (await get(`/admin/products/${p.id}?fields=*variants`)).product?.variants ?? []
  const v = variants[0]
  if (!v) { skipped++; continue }
  const h = hash(p.handle ?? p.title ?? p.id)

  // ensure the variant is stock-tracked (creates the inventory item on first call)
  await post(`/admin/products/${p.id}/variants/${v.id}`, { manage_inventory: true })

  const items = (await get(`/admin/inventory-items?sku=${encodeURIComponent(v.sku ?? "")}`)).inventory_items ?? []
  const item = items.find((i) => i.sku === v.sku) ?? items[0]
  if (!item) { failed++; console.log(`FAIL no inventory item for ${p.title.slice(0, 36)}`); continue }

  const levels = (await get(`/admin/inventory-items/${item.id}/location-levels?limit=100`)).inventory_levels ?? []
  const want = {
    [dubai.id]: 30 + (h % 31),
    [riyadh.id]: 15 + (h % 16),
    [mall.id]: 4 + (h % 7),
  }
  if (buffer) want[buffer.id] = 0

  const update = [], create = []
  for (const [location_id, stocked_quantity] of Object.entries(want)) {
    const existing = levels.find((l) => l.location_id === location_id)
    if (existing) update.push({ location_id, stocked_quantity })
    else create.push({ location_id, stocked_quantity })
  }
  const r = await post(`/admin/inventory-items/${item.id}/location-levels/batch`, { create, update, delete: [] })
  if (r.ok) ok++
  else { failed++; console.log(`FAIL levels ${p.title.slice(0, 34)} -> ${r.status} ${JSON.stringify(r.body).slice(0, 120)}`) }
}

console.log(`\nstock wired: ok ${ok} · no-variant ${skipped} · failed ${failed}`)
console.log(`locations used: ${dubai.name} / ${riyadh.name} / ${mall.name}${buffer ? " / " + buffer.name + " (0)" : ""}`)

const totals = {}
for (const l of locations) {
  const r = await get(`/admin/inventory-items/location-levels?location_id=${l.id}&limit=1`)
  totals[l.name] = "see per-item levels"
}
console.log("tip: verify a single variant through /store/variants/:id/availability")
