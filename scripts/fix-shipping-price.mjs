#!/usr/bin/env node
/**
 * Corrects the UAE shipping option price.
 *
 * Same unit bug as the product prices: the option was created with amount 2500 assuming minor
 * units, which renders as AED 2,500.00. Medusa stores major units, so standard delivery is 25.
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

const list = (await (await fetch(`${BASE}/admin/shipping-options?limit=100`, { headers: H })).json()).shipping_options ?? []
const opt = list.find((o) => o.name === "Standard Delivery — UAE")
if (!opt) { console.error("option not found"); process.exit(1) }

const r = await fetch(`${BASE}/admin/shipping-options/${opt.id}`, {
  method: "POST",
  headers: H,
  body: JSON.stringify({ prices: [{ currency_code: "aed", amount: 25 }] }),
})
const data = await r.json().catch(() => ({}))
console.log(`${r.ok ? "OK  " : "FAIL"} ${opt.name} -> ${r.status}`)
if (r.ok) {
  const p = (data.shipping_option?.prices ?? []).find((x) => x.currency_code === "aed")
  console.log(`  aed price now: ${p?.amount ?? "(see admin)"}`)
}
