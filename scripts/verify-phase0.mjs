#!/usr/bin/env node
/**
 * Phase 0 acceptance proof — runs against the live Medusa server on :9000.
 *
 * Proves, with real HTTP calls against the real database:
 *   1. /health is green
 *   2. admin auth works (emailpass) using the password FILE (never argv)
 *   3. the seeded regions / sales channels / stock locations are readable through the Admin API
 *   4. a publishable API key can be created and linked to a sales channel
 *   5. a product created through the Admin API is readable through the Store API using that key
 *
 * Usage: node scripts/verify-phase0.mjs
 * Exits non-zero on the first failed assertion.
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const BASE = process.env.MEDUSA_URL ?? "http://localhost:9000"
const EMAIL = process.env.ADMIN_EMAIL ?? "hossammasoud1993@gmail.com"
const PW_FILE = process.env.ADMIN_PW_FILE ?? path.join(os.homedir(), ".config/drscent/admin.pw")

const fail = (m) => { console.error("FAIL: " + m); process.exit(1) }
const ok = (m) => console.log("  OK   " + m)

async function j(method, p, { body, token, key } = {}) {
  const headers = { "content-type": "application/json" }
  if (token) headers.authorization = `Bearer ${token}`
  if (key) headers["x-publishable-api-key"] = key
  const r = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined })
  const text = await r.text()
  let data
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  if (!r.ok) fail(`${method} ${p} -> ${r.status} ${text.slice(0, 400)}`)
  return data
}

console.log(`\nPhase 0 verification against ${BASE}\n${"-".repeat(56)}`)

// 1) health
const health = await j("GET", "/health")
const healthOk = health === "OK" || (health && (health.status === "ok" || health.status === "OK"))
if (!healthOk) fail(`health payload unexpected: ${JSON.stringify(health)}`)
ok(`/health -> ${typeof health === "string" ? health : JSON.stringify(health)}`)

// 2) admin auth (password read from file)
if (!fs.existsSync(PW_FILE)) fail(`missing password file ${PW_FILE}`)
const password = fs.readFileSync(PW_FILE, "utf8").trim()
const auth = await j("POST", "/auth/user/emailpass", { body: { email: EMAIL, password } })
if (!auth?.token) fail("no token returned from /auth/user/emailpass")
const token = auth.token
ok(`admin auth -> token acquired for ${EMAIL}`)

// 3) seeded data through the Admin API
const regions = await j("GET", "/admin/regions?limit=5", { token })
const channels = await j("GET", "/admin/sales-channels?limit=10", { token })
const locations = await j("GET", "/admin/stock-locations?limit=10", { token })
if (!regions.regions?.length) fail("no regions in DB")
if (!channels.sales_channels?.length) fail("no sales channels in DB")
if (!locations.stock_locations?.length) fail("no stock locations in DB")
ok(`regions: ${regions.regions.map(r => `${r.name}/${r.currency_code}`).join(", ")}`)
ok(`sales channels: ${channels.sales_channels.map(s => s.name).join(", ")}`)
ok(`stock locations: ${locations.stock_locations.map(l => l.name).join(", ")}`)

// 4) publishable key linked to the first channel
const existingKeys = await j("GET", "/admin/api-keys?limit=10&type=publishable", { token })
let pkey = existingKeys.api_keys?.find(k => k.title === "Phase 0 verification key")
if (!pkey) {
  pkey = await j("POST", "/admin/api-keys", { token, body: { title: "Phase 0 verification key", type: "publishable" } })
  pkey = pkey.api_key
  await j("POST", `/admin/api-keys/${pkey.id}/sales-channels`, {
    token,
    body: { add: [channels.sales_channels[0].id], remove: [] },
  })
}
if (!pkey?.token) fail("publishable key has no token")
ok(`publishable key ready (${pkey.token.slice(0, 12)}…) linked to "${channels.sales_channels[0].name}"`)

// 5) product write via Admin API, read back via Store API
// A product is not in a sales channel automatically — the Store API filters by the key's
// channel, so the association is part of the write, not an afterthought.
const currency = regions.regions[0].currency_code
const channelId = channels.sales_channels[0].id

// keep the DB clean across re-runs: remove earlier verification products
const stale = await j("GET", "/admin/products?limit=50", { token })
for (const p of stale.products ?? []) {
  if (p.title?.startsWith("Phase 0 Verification Product")) {
    await j("DELETE", `/admin/products/${p.id}`, { token })
    console.log(`  ..   removed stale verification product ${p.id}`)
  }
}

const title = `Phase 0 Verification Product ${new Date().toISOString().slice(0, 16)}`
const created = await j("POST", "/admin/products", {
  token,
  body: {
    title,
    status: "published",
    sales_channels: [{ id: channelId }],
    options: [{ title: "Size", values: ["50ml"] }],
    variants: [{
      title: "50ml",
      sku: `P0-${Date.now()}`,
      manage_inventory: false,
      prices: [{ amount: 9900, currency_code: currency }],
      options: { Size: "50ml" },
    }],
  },
})
const productId = created.product?.id
if (!productId) fail("product creation returned no id")
ok(`created product via Admin API: ${productId} (${currency} 99.00, published, in channel)`)

const store = await j("GET", `/store/products?handle=${created.product.handle}`, { key: pkey.token })
const found = store.products?.find(p => p.id === productId)
if (!found) fail(`product ${productId} not visible through the Store API with the publishable key`)
ok(`read back via Store API: "${found.title}" (${found.variants?.length ?? 0} variant, ${found.variants?.[0]?.calculated_price?.calculated_amount ?? "n/a"} ${currency})`)

console.log(`${"-".repeat(56)}\nPHASE 0 PASSED — health, auth, seeded regions/channels/locations, publishable key, admin->store round-trip.\n`)
