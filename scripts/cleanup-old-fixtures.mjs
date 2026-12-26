#!/usr/bin/env node
/**
 * Deletes the Phase 0 / Phase 1 verification products.
 *
 * They were scratch fixtures from earlier acceptance runs and render as nonsense in the
 * storefront ("Phase 0 Verification Product … AED 39,600"). Phase 2's product is kept because
 * scripts/phase2b-order-completion.mjs places real orders against it; the phase1 script recreates
 * its own product on demand.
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
const H = { authorization: `Bearer ${token}` }

const products = (await (await fetch(`${BASE}/admin/products?limit=200`, { headers: H })).json()).products ?? []
const junk = products.filter((p) => /^Phase (0|1) Verification Product/.test(p.title ?? ""))
if (!junk.length) console.log("no leftover phase 0/1 products")

for (const p of junk) {
  const r = await fetch(`${BASE}/admin/products/${p.id}`, { method: "DELETE", headers: H })
  console.log(`${r.ok ? "DELETED" : "FAIL   "} ${p.title} -> ${r.status}`)
}
