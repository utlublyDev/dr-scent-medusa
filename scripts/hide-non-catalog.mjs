#!/usr/bin/env node
/**
 * Hides products that must not appear in the storefront.
 *
 * Deleting fails when a product is referenced by an existing order, so the fallback is to unpublish
 * (status: draft) — the Store API only serves published products.
 *
 * Targets: the Medusa starter's demo clothing line, and the internal verification fixture.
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

const HIDE = /^(Medusa T-Shirt|Medusa Shorts|Medusa Sweatshirt|Medusa Sweatpants|Phase \d Verification Product)/

const products = (await (await fetch(`${BASE}/admin/products?limit=300`, { headers: H })).json()).products ?? []
for (const p of products) {
  if (!HIDE.test(p.title ?? "") || p.status === "draft") continue
  const r = await fetch(`${BASE}/admin/products/${p.id}`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ status: "draft" }),
  })
  console.log(`${r.ok ? "DRAFTED " : "FAIL    "} ${p.title} -> ${r.status}`)
}

const after = (await (await fetch(`${BASE}/admin/products?limit=300`, { headers: H })).json()).products ?? []
const published = after.filter((p) => p.status === "published")
console.log(`\npublished now: ${published.length}`)
console.log("sample:", published.slice(0, 4).map((p) => p.title).join(" · "))
