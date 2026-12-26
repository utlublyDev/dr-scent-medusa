#!/usr/bin/env node
/**
 * Imports Dr. Scent's REAL catalogue from data/drscent-catalog.json (scraped from dr-scent.com,
 * 66 products across fabric sprays, aroma oils, humidifier oils, aerosols, diffusers).
 *
 * - products are published to the App sales channel
 * - AED is the source price; other GCC currencies are DERIVED at fixed factors
 *   (sar 1.02, qar 0.99, kwd 0.083, bhd 0.103, omr 0.105) — flagged, because real per-market
 *   price lists are a business decision, not a conversion
 * - descriptions are intentionally left empty rather than invented; the PDP handles absence
 * - the Medusa starter's demo clothing line is removed: Dr. Scent sells fragrance, not apparel
 *
 * Idempotent: products are matched by handle and skipped when they already exist.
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

const FACTORS = { aed: 1, sar: 1.02, qar: 0.99, kwd: 0.083, bhd: 0.103, omr: 0.105 }
const CATEGORY_LABEL = {
  "fabric-spray": "Fabric Spray",
  aroma: "Aroma Oil",
  "humidifier-oil": "Humidifier Oil",
  aerosol: "Aerosol Air Freshener",
  diffuser: "Diffuser",
  offers: "Offer",
  "best-selling-products": "Best Seller",
}

const slug = (s) =>
  s.toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 70)

const catalog = JSON.parse(fs.readFileSync(path.join(process.cwd(), "data/drscent-catalog.json"), "utf8"))

// ---------- channels ----------
const channels = (await (await fetch(`${BASE}/admin/sales-channels?limit=100`, { headers: H })).json()).sales_channels
const app = channels.find((c) => c.name === "Dr. Scent App")
if (!app) { console.error("App channel missing"); process.exit(1) }

// ---------- remove the demo clothing ----------
const existing = (await (await fetch(`${BASE}/admin/products?limit=200`, { headers: H })).json()).products ?? []
const CLOTHING = /^(Medusa T-Shirt|Medusa Shorts|Medusa Sweatshirt|Medusa Sweatpants)$/
for (const p of existing.filter((x) => CLOTHING.test(x.title ?? ""))) {
  const r = await fetch(`${BASE}/admin/products/${p.id}`, { method: "DELETE", headers: H })
  console.log(`${r.ok ? "REMOVED " : "FAIL    "} demo clothing: ${p.title}`)
}

// ---------- import ----------
let created = 0, skipped = 0, failed = 0
for (const item of catalog) {
  const handle = slug(item.title)
  const already = existing.find((p) => p.handle === handle)
  if (already) { skipped++; continue }

  const aed = Number(item.price)
  if (!Number.isFinite(aed) || aed <= 0) { failed++; continue }

  const body = {
    title: item.title,
    handle,
    status: "published",
    sales_channels: [{ id: app.id }],
    thumbnail: item.image || undefined,
    images: item.image ? [{ url: item.image }] : [],
    options: [{ title: "Format", values: ["Standard"] }],
    variants: [{
      title: "Standard",
      sku: `DS-${handle.slice(0, 24).toUpperCase()}`,
      manage_inventory: false,
      prices: Object.entries(FACTORS).map(([currency_code, f]) => ({
        currency_code,
        amount: Math.round(aed * f * 100) / 100,
      })),
      options: { Format: "Standard" },
    }],
    metadata: {
      source: "dr-scent.com",
      source_url: item.url || null,
      category: CATEGORY_LABEL[item.category] ?? item.category,
      price_aed: aed,
    },
  }

  const r = await fetch(`${BASE}/admin/products`, { method: "POST", headers: H, body: JSON.stringify(body) })
  if (r.ok) { created++; if (created % 10 === 0) console.log(`  .. ${created} imported`); }
  else {
    failed++
    const e = (await r.text()).slice(0, 160)
    console.log(`FAIL ${item.title.slice(0, 40)} -> ${r.status} ${e}`)
  }
}

console.log(`\nimport: created ${created} · skipped(existing) ${skipped} · failed ${failed}`)
const after = (await (await fetch(`${BASE}/admin/products?limit=300`, { headers: H })).json()).products ?? []
console.log(`published products now: ${after.filter((p) => p.status === "published").length}`)
