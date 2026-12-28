# Database snapshot — Dr. Scent Medusa backend

Full snapshot of the local Medusa v2 database (`drscent_medusa`, PostgreSQL), taken 2026-12-28.

## Contents

| File | What | Size |
| --- | --- | --- |
| `drscent_medusa.sql.gz` | `pg_dump --no-owner --no-privileges` of `drscent_medusa` — 154 tables, everything schema + data | ~575 KB |

Highlights: 83 products, 91 inventory items / 679 levels, 6 fulfilment sets, 18 geo zones,
128 currencies, 52 locales, 52 orders, 32 customers, 144 carts, 193 MikroORM migrations.

## Restore

```bash
createdb drscent_medusa
gunzip -c db/drscent_medusa.sql.gz | psql -d drscent_medusa
cd apps/backend && npx medusa db:migrate    # no-op if the dump is current
```

Then set `DATABASE_URL=postgres://<user>@127.0.0.1:5432/drscent_medusa` in `apps/backend/.env`
and start the backend with `npm run backend:dev`.

## Scrubbed before publishing

Credential columns only, replaced in an export copy (live database untouched):

- `api_key.token`, `api_key.salt`, `api_key.redacted` → `REDACTED` / `REDACTED_<id>`
- `user.email` → `admin@example.com`

Rows themselves are demo data (customer emails already use `dr-scent.test` / `example.com`).
Store secrets (`COOKIE_SECRET`, `JWT_SECRET`, payment provider keys, SMTP) live only in `.env`
and are not part of the dump. If you restore this database and reuse the API keys, rotate them.
