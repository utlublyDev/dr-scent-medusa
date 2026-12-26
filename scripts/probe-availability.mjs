#!/usr/bin/env node
// Diagnostic: dump the shape of a Store API product variant so we assert on real fields.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"
const BASE = "http://localhost:9000"
const PW = fs.readFileSync(path.join(os.homedir(), ".config/drscent/admin.pw"), "utf8").trim()
const EMAIL = "hossammasoud1993@gmail.com"
const token = (await (await fetch(`${BASE}/auth/user/emailpass`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PW }) })).json()).token

const keys = (await (await fetch(`${BASE}/admin/api-keys?limit=100&type=publishable`, { headers: { authorization: `Bearer ${token}` } })).json()).api_keys
const regions = (await (await fetch(`${BASE}/admin/regions?limit=50`, { headers: { authorization: `Bearer ${token}` } })).json()).regions
const uae = regions.find(r => r.currency_code === "aed")
const products = (await (await fetch(`${BASE}/admin/products?limit=100`, { headers: { authorization: `Bearer ${token}` } })).json()).products
const p2 = products.find(p => p.title?.startsWith("Phase 2 Verification Product"))
if (!p2) { console.log("no phase 2 product"); process.exit(1) }

for (const title of ["Dr. Scent App — publishable key", "Marketplace — publishable key"]) {
  const k = keys.find(x => x.title === title)
  const url = `${BASE}/store/products?id=${p2.id}&region_id=${uae.id}&fields=*variants.inventory_quantity,*variants.manage_inventory,*variants.calculated_price`
  const r = await fetch(url, { headers: { "x-publishable-api-key": k.token } })
  const d = await r.json()
  const v = d.products?.[0]?.variants?.[0]
  console.log(`\n=== ${title} (HTTP ${r.status}) ===`)
  console.log("products returned:", d.products?.length ?? 0)
  console.log("variant keys:", v ? Object.keys(v).sort().join(", ") : "(no variant)")
  console.log("inventory_quantity:", v?.inventory_quantity, "| manage_inventory:", v?.manage_inventory)
  console.log("calculated_price:", JSON.stringify(v?.calculated_price ?? null))
}
