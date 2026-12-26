#!/usr/bin/env node
/**
 * Corrects demo prices.
 *
 * Why this exists: the Phase 1/2 scripts seeded amounts like 99900 assuming minor units (cents),
 * but Medusa stores `amount` in the currency's MAJOR unit — so those products rendered as
 * "AED 99,900.00" in the storefront. This sets sane, distinct, per-currency prices and documents
 * the unit once and for all.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const BASE = process.env.MEDUSA_URL ?? "http://localhost:9000"
const EMAIL = process.env.ADMIN_EMAIL ?? "hossammasoud1993@gmail.com"
const PW_FILE = process.env.ADMIN_PW_FILE ?? path.join(os.homedir(), ".config/drscent/admin.pw")
const token = (await (await fetch(`${BASE}/auth/user/emailpass`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: fs.readFileSync(PW_FILE, "utf8").trim() }),
})).json()).token
if (!token) { console.error("auth failed"); process.exit(1) }

const H = { "content-type": "application/json", authorization: `Bearer ${token}` }

// major units, distinct per market
const PRICES = { aed: 249, sar: 259, qar: 249, kwd: 24.9, bhd: 249, omr: 249 }

const products = (await (await fetch(`${BASE}/admin/products?limit=200&fields=*variants`, { headers: H })).json()).products ?? []
const targets = products.filter((p) => /^Phase [12] Verification Product/.test(p.title ?? ""))
if (!targets.length) { console.error("no verification products found"); process.exit(1) }

for (const p of targets) {
  const variants = (p.variants ?? []).map((v) => ({
    id: v.id,
    prices: Object.entries(PRICES).map(([currency_code, amount]) => ({ currency_code, amount })),
  }))
  const r = await fetch(`${BASE}/admin/products/${p.id}`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ variants }),
  })
  console.log(`${r.ok ? "OK  " : "FAIL"} ${p.title} -> ${r.status}`)
}

const check = (await (await fetch(`${BASE}/admin/products?limit=200&fields=*variants.calculated_price`, { headers: H })).json()).products ?? []
for (const p of check.filter((x) => /^Phase 2 Verification/.test(x.title ?? "")).slice(0, 1)) {
  const v = p.variants?.[0]
  console.log(`sample: ${p.title} -> ${v?.calculated_price?.calculated_amount} ${v?.calculated_price?.currency_code}`)
}
