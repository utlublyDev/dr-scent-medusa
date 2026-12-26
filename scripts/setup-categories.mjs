#!/usr/bin/env node
/**
 * Turns the catalogue's metadata.category into REAL Medusa product categories so the storefront's
 * filter chips are backed by the API (`/store/product-categories`) instead of client-side guessing.
 *
 * Idempotent: categories are matched by handle; product links are re-asserted each run.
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

const WANT = [
  { handle: "aroma-oil", name: "Aroma Oil", meta: "aroma" },
  { handle: "fabric-spray", name: "Fabric Spray", meta: "fabric-spray" },
  { handle: "humidifier-oil", name: "Humidifier Oil", meta: "humidifier-oil" },
  { handle: "aerosol", name: "Aerosol Air Freshener", meta: "aerosol" },
  { handle: "diffuser", name: "Diffusers", meta: "diffuser" },
]

const existing = (await get("/admin/product-categories?limit=100")).product_categories ?? []
const catId = {}
for (const c of WANT) {
  const found = existing.find((x) => x.handle === c.handle)
  if (found) { catId[c.meta] = found.id; continue }
  const r = await post("/admin/product-categories", { name: c.name, handle: c.handle, is_active: true })
  const id = r.body?.product_category?.id
  if (!id) { console.log(`FAIL category ${c.name} -> ${r.status}`); continue }
  catId[c.meta] = id
  console.log(`CREATED category ${c.name}`)
}

// assign products by metadata.category
const products = (await get("/admin/products?limit=300")).products ?? []
let linked = 0, unassigned = 0
for (const p of products) {
  if (p.status !== "published") continue
  const meta = (p.metadata?.category ?? "").toString().toLowerCase().replace(/\s+/g, "-")
  const key = Object.keys(catId).find((k) => meta.includes(k))
  if (!key) { unassigned++; continue }
  const r = await post(`/admin/product-categories/${catId[key]}/products`, { add: [p.id] })
  if (r.ok || r.status === 200) linked++
  else console.log(`FAIL link ${p.title?.slice(0, 30)} -> ${r.status}`)
}

const after = (await get("/admin/product-categories?limit=100")).product_categories ?? []
console.log(`\ncategories: ${after.length} · linked products: ${linked} · unassigned: ${unassigned}`)
for (const c of after) console.log(`  ${c.name.padEnd(24)} ${c.handle}`)
