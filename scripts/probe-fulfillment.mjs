#!/usr/bin/env node
// Diagnostic: what fulfilment / tax / payment plumbing already exists for the UAE region.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"
const BASE = "http://localhost:9000"
const PW = fs.readFileSync(path.join(os.homedir(), ".config/drscent/admin.pw"), "utf8").trim()
const token = (await (await fetch(`${BASE}/auth/user/emailpass`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "hossammasoud1993@gmail.com", password: PW }) })).json()).token
const H = { authorization: `Bearer ${token}` }
const get = async (p) => { const r = await fetch(BASE + p, { headers: H }); const t = await r.text(); try { return JSON.parse(t) } catch { return { _raw: t.slice(0, 200), _status: r.status } } }

const profiles = await get("/admin/shipping-profiles?limit=10")
console.log("shipping profiles:", JSON.stringify((profiles.shipping_profiles ?? []).map(p => ({ id: p.id, name: p.name })), null, 1))

const locs = await get("/admin/stock-locations?limit=20")
const dubai = (locs.stock_locations ?? []).find(l => l.name === "Dubai DC")
console.log("dubai id:", dubai?.id)

if (dubai) {
  const fsets = await get(`/admin/stock-locations/${dubai.id}/fulfillment-sets`)
  console.log("fulfillment sets:", JSON.stringify(fsets, null, 1).slice(0, 800))
  const provs = await get(`/admin/stock-locations/${dubai.id}/fulfillment-providers`)
  console.log("fulfillment providers:", JSON.stringify(provs, null, 1).slice(0, 600))
}

const tax = await get("/admin/tax-regions?limit=20")
console.log("tax regions:", JSON.stringify((tax.tax_regions ?? []).map(t => ({ cc: t.country_code, provider: t.provider_id, rates: t.tax_rates?.length })), null, 1))

const regions = await get("/admin/regions?limit=20")
const uae = (regions.regions ?? []).find(r => r.currency_code === "aed")
console.log("UAE region:", JSON.stringify({ id: uae?.id, pp: uae?.payment_providers?.map(p => p.id ?? p), auto: uae?.automatic_taxes }, null, 1))
const sp = await get(`/store/payment-providers?region_id=${uae?.id}`)
console.log("store payment providers:", JSON.stringify(sp, null, 1).slice(0, 400))
