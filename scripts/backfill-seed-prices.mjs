#!/usr/bin/env node
/**
 * Gives the starter's demo products (Medusa T-Shirt, Shorts, Sweatshirt, Sweatpants) a price in every
 * GCC currency, so the storefront grid never renders "—" for a published product.
 *
 * These are the Medusa starter's sample items, not Dr. Scent products. Their AED price is derived
 * from their existing EUR price at a fixed 4.0 factor (EUR->AED peg-ish) and the rest from AED, so
 * relative pricing stays sensible. Replace wholesale when the real catalogue is imported.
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
const EUR_TO_AED = 4.0

const products = (await (await fetch(`${BASE}/admin/products?limit=200&fields=*variants,*variants.prices`, { headers: H })).json()).products ?? []
const published = products.filter((p) => p.status === "published")

let touched = 0
for (const p of published) {
  const variants = []
  for (const v of p.variants ?? []) {
    const prices = v.prices ?? []
    const hasAed = prices.some((x) => x.currency_code === "aed")
    if (hasAed) continue
    const eur = prices.find((x) => x.currency_code === "eur")?.amount
    const base = eur ? Math.round(Number(eur) * EUR_TO_AED) : 149
    variants.push({
      id: v.id,
      prices: Object.entries(FACTORS).map(([currency_code, f]) => ({
        currency_code,
        amount: Math.round(base * f * 100) / 100,
      })),
    })
  }
  if (!variants.length) continue
  const r = await fetch(`${BASE}/admin/products/${p.id}`, { method: "POST", headers: H, body: JSON.stringify({ variants }) })
  console.log(`${r.ok ? "OK  " : "FAIL"} ${p.title} -> ${r.status} (${variants.length} variant(s))`)
  if (r.ok) touched++
}
console.log(`\nproducts backfilled with GCC prices: ${touched}`)
