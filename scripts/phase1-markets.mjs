#!/usr/bin/env node
/**
 * Phase 1 — markets (regions) and stores (sales channels), built and verified against the live
 * Medusa server and the real database. Idempotent: safe to re-run.
 *
 * Builds:
 *   · 6 GCC regions: UAE/AED, KSA/SAR, Qatar/QAR, Kuwait/KWD, Bahrain/BHD, Oman/OMR
 *   · 6 sales channels: App, Web, B2B, Retail/POS, Marketplace, Kiosk
 *   · one publishable API key per channel, each bound to exactly its own channel
 *   · the warehouse stock location bound to all six channels (so availability is per channel)
 *
 * Verifies (assertions, non-zero exit on failure):
 *   1. /store/regions returns the six markets with the right currencies
 *   2. a product published only to the App channel is invisible to the B2B key
 *      and visible to the App key
 *   3. the same variant resolves a different price per region (AED vs SAR vs KWD)
 *
 * Usage: node scripts/phase1-markets.mjs
 */
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

const BASE = process.env.MEDUSA_URL ?? "http://localhost:9000"
const EMAIL = process.env.ADMIN_EMAIL ?? "hossammasoud1993@gmail.com"
const PW_FILE = process.env.ADMIN_PW_FILE ?? path.join(os.homedir(), ".config/drscent/admin.pw")

const REGIONS = [
  { name: "United Arab Emirates", currency_code: "aed", countries: ["ae"] },
  { name: "Saudi Arabia",         currency_code: "sar", countries: ["sa"] },
  { name: "Qatar",                currency_code: "qar", countries: ["qa"] },
  { name: "Kuwait",               currency_code: "kwd", countries: ["kw"] },
  { name: "Bahrain",              currency_code: "bhd", countries: ["bh"] },
  { name: "Oman",                 currency_code: "omr", countries: ["om"] },
]

const CHANNELS = [
  { name: "Dr. Scent App",       description: "iOS + Android consumer app" },
  { name: "Web Store",           description: "dr-scent.com storefront" },
  { name: "B2B Wholesale",       description: "Distributors, pharmacies, salons" },
  { name: "Retail / POS",        description: "Physical stores and kiosks" },
  { name: "Marketplace",         description: "Amazon / Noon listings" },
  { name: "Kiosk",               description: "Mall kiosk demo and in-store sales" },
]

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
  if (!r.ok) fail(`${method} ${p} -> ${r.status} ${r.text.slice(0, 300)}`)
  return r.data
}

console.log(`\nPhase 1 — markets × channels against ${BASE}\n${"-".repeat(60)}`)

// ---------- auth ----------
if (!fs.existsSync(PW_FILE)) fail(`missing ${PW_FILE}`)
const password = fs.readFileSync(PW_FILE, "utf8").trim()
const auth = await must("POST", "/auth/user/emailpass", { body: { email: EMAIL, password } })
if (!auth?.token) fail("no admin token")
const token = auth.token
ok(`admin auth (${EMAIL})`)

// ---------- helper: find-or-create ----------
async function findByName(listPath, key, name, field = "name") {
  const data = await must("GET", listPath, { token })
  return (data[key] ?? []).find((x) => x[field] === name)
}

// ---------- 1) regions ----------
const existingRegions = (await must("GET", "/admin/regions?limit=100", { token })).regions
const regionByName = new Map(existingRegions.map((r) => [r.name, r]))

// the starter seeds a "Europe" region; it owns countries we do not want and blocks no market,
// but leaving it would show a 7th market to clients. Remove it so /store/regions is exactly GCC.
const europa = regionByName.get("Europe")
if (europa) {
  const del = await j("DELETE", `/admin/regions/${europa.id}`, { token })
  if (del.ok) note(`removed seeded region "Europe" (${europa.id})`)
  else note(`could not remove "Europe" (${del.status}) — leaving it in place`)
}

const regions = {}
for (const spec of REGIONS) {
  let r = regionByName.get(spec.name)
  if (!r) {
    r = (await must("POST", "/admin/regions", {
      token,
      body: {
        name: spec.name,
        currency_code: spec.currency_code,
        countries: spec.countries,
        payment_providers: ["pp_system_default"],
        automatic_taxes: true,
      },
    })).region
    note(`created region ${spec.name} (${spec.currency_code.toUpperCase()})`)
  } else {
    note(`region exists: ${spec.name}`)
  }
  regions[spec.currency_code] = r
}
ok(`regions ready: ${REGIONS.map((r) => `${r.name}/${r.currency_code}`).join(" · ")}`)

// ---------- 2) sales channels ----------
// reuse the seeded default channel as the App channel instead of leaving a stray one
const seeded = (await must("GET", "/admin/sales-channels?limit=100", { token })).sales_channels
  .find((c) => c.name === "Default Sales Channel")
if (seeded) {
  // Medusa 2.x updates via POST /:id, not PATCH
  await must("POST", `/admin/sales-channels/${seeded.id}`, { token, body: { name: CHANNELS[0].name, description: CHANNELS[0].description } })
  note(`renamed "Default Sales Channel" -> "${CHANNELS[0].name}"`)
}

const channels = {}
for (const spec of CHANNELS) {
  let c = await findByName("/admin/sales-channels?limit=100", "sales_channels", spec.name)
  if (!c) {
    c = (await must("POST", "/admin/sales-channels", { token, body: { name: spec.name, description: spec.description } })).sales_channel
    note(`created channel ${spec.name}`)
  }
  channels[spec.name] = c
}
ok(`channels ready: ${Object.keys(channels).join(" · ")}`)

// ---------- 3) stock location bound to every channel ----------
const locations = (await must("GET", "/admin/stock-locations?limit=100", { token })).stock_locations
if (!locations.length) fail("no stock location to bind")
const location = locations[0]
await must("POST", `/admin/stock-locations/${location.id}/sales-channels`, {
  token,
  body: { add: Object.values(channels).map((c) => c.id), remove: [] },
})
ok(`stock location "${location.name}" bound to all ${Object.keys(channels).length} channels`)

// ---------- 4) one publishable key per channel ----------
const keys = {}
for (const [name, channel] of Object.entries(channels)) {
  const title = `${name} — publishable key`
  const all = (await must("GET", "/admin/api-keys?limit=100&type=publishable", { token })).api_keys ?? []
  let k = all.find((x) => x.title === title)
  if (!k) {
    k = (await must("POST", "/admin/api-keys", { token, body: { title, type: "publishable" } })).api_key
  }
  await must("POST", `/admin/api-keys/${k.id}/sales-channels`, { token, body: { add: [channel.id], remove: [] } })
  keys[name] = k
  note(`key for ${name}: ${k.token.slice(0, 14)}…`)
}
ok(`publishable keys ready: ${Object.keys(keys).length}`)

// tidy: exactly one key per channel — remove the seeded default and the Phase 0 scratch key
const expectedTitles = new Set(CHANNELS.map((c) => `${c.name} — publishable key`))
const allKeys = (await must("GET", "/admin/api-keys?limit=100&type=publishable", { token })).api_keys ?? []
for (const k of allKeys) {
  if (!expectedTitles.has(k.title)) {
    // a publishable key must be revoked before it can be deleted
    await j("POST", `/admin/api-keys/${k.id}/revoke`, { token })
    const del = await j("DELETE", `/admin/api-keys/${k.id}`, { token })
    if (del.ok) note(`removed stale key "${k.title}"`)
    else note(`could not remove stale key "${k.title}" (${del.status} ${String(del.text).slice(0, 120)})`)
  }
}

// ---------- verification ----------
console.log(`\n${"-".repeat(60)}\nVERIFICATION\n${"-".repeat(60)}`)

// 5) stores see the six markets
const storeRegions = (await must("GET", "/store/regions?limit=50", { key: keys["Dr. Scent App"].token })).regions
const storeCurrencies = storeRegions.map((r) => r.currency_code).sort()
const expected = REGIONS.map((r) => r.currency_code).sort()
if (JSON.stringify(storeCurrencies) !== JSON.stringify(expected)) {
  fail(`store regions mismatch. expected ${expected.join(",")} got ${storeCurrencies.join(",")}`)
}
ok(`/store/regions returns exactly ${storeRegions.length} GCC markets: ${storeCurrencies.join(", ")}`)

// 6) per-region pricing + per-channel visibility, on one real product
// Distinct amount per currency so the test proves per-region price RESOLUTION, not a currency echo.
// Medusa returns `calculated_amount` exactly as stored (no minor-unit division).
const amounts = { aed: 99900, sar: 109900, qar: 104900, kwd: 89900, bhd: 97400, omr: 102900 }
const appChannelId = channels["Dr. Scent App"].id

// clean previous verification products
const allProducts = (await must("GET", "/admin/products?limit=100", { token })).products ?? []
for (const p of allProducts) {
  if (p.title?.startsWith("Phase 1 Verification Product")) {
    await j("DELETE", `/admin/products/${p.id}`, { token })
  }
}

const created = await must("POST", "/admin/products", {
  token,
  body: {
    title: `Phase 1 Verification Product ${new Date().toISOString().slice(0, 16)}`,
    status: "published",
    sales_channels: [{ id: appChannelId }],   // App only — B2B must NOT see it
    options: [{ title: "Size", values: ["50ml"] }],
    variants: [{
      title: "50ml",
      sku: `P1-${Date.now()}`,
      manage_inventory: false,
      prices: Object.entries(amounts).map(([currency_code, amount]) => ({ currency_code, amount })),
      options: { Size: "50ml" },
    }],
  },
})
const product = created.product
const variantId = product.variants?.[0]?.id
if (!product?.id || !variantId) fail("verification product/variant not created")
ok(`product ${product.id} created, published ONLY to "${CHANNELS[0].name}" with prices in 6 currencies`)

// 6a) visibility per channel
const asApp = await must("GET", `/store/products?id=${product.id}`, { key: keys["Dr. Scent App"].token })
if (!asApp.products?.length) fail("product not visible through the App channel key")
ok(`visible through App key (${asApp.products.length} hit)`)

const asB2B = await must("GET", `/store/products?id=${product.id}`, { key: keys["B2B Wholesale"].token })
if (asB2B.products?.length) fail("product LEAKED into the B2B channel — channel scoping is broken")
ok(`invisible through B2B key (0 hits) — channel scoping works`)

// 6b) same variant, price per region
const seen = new Map()
for (const cur of ["aed", "sar", "kwd"]) {
  const regionId = regions[cur].id
  const res = await must("GET", `/store/products?id=${product.id}&region_id=${regionId}&fields=*variants.calculated_price`, { key: keys["Dr. Scent App"].token })
  const v = res.products?.[0]?.variants?.find((x) => x.id === variantId)
  const calc = v?.calculated_price
  if (!calc) fail(`no calculated_price for region ${cur}`)
  if (calc.currency_code !== cur) fail(`region ${cur} returned currency ${calc.currency_code}`)
  const got = Number(calc.calculated_amount)
  if (got !== amounts[cur]) fail(`region ${cur}: expected ${amounts[cur]}, got ${got}`)
  if (seen.has(got)) fail(`regions ${seen.get(got)} and ${cur} resolved the SAME amount ${got} — not region-scoped`)
  seen.set(got, cur)
  ok(`region ${regions[cur].name.padEnd(22)} -> ${got} ${cur.toUpperCase()}  (configured ${amounts[cur]})`)
}

console.log(`${"-".repeat(60)}\nPHASE 1 PASSED — 6 GCC markets, 6 channels, per-channel keys, per-region pricing, no channel leakage.\n`)
