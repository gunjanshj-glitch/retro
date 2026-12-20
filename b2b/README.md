# Retro Holidays B2B API

A separate application that gives travel partners the Retro Holidays catalogue and quotation engine over HTTPS:
every destination (with coordinates, to draw a map), each destination's outings and usual length, and priced
day-by-day quotations with a trade price and a suggested retail price.

* **Design and decisions:** [docs/DESIGN.md](docs/DESIGN.md)
* **API contract:** [openapi.yaml](openapi.yaml) (OpenAPI 3.1; load it into Swagger UI, Postman or Insomnia)
* **Changes:** [CHANGELOG.md](CHANGELOG.md)

It is its own Cloudflare Worker (`atlas-b2b`), with its own D1 database (`atlas-b2b`) and hostname
(`api.retroholidays.in`). It shares only the engine (`packages/core/atlas/engine`, compiled in) and the catalogue the
site already serves (read from `ATLAS_ORIGIN`), so the same trip prices the same in the planner and the API.

## Layout

| Path | What |
| --- | --- |
| `src/app.ts` | The API as a `fetch` handler: routes, keys, scopes, limits, idempotency, CORS |
| `src/places.ts` | Regions, places, GeoJSON, place detail, packages |
| `src/quotes.ts` | Request validation, pricing with the engine, the partner view of a quote, booking requests |
| `src/d1-store.ts` / `src/memory-store.ts` | Storage on D1 (production) and in memory (tests, local) |
| `src/worker.ts` | The Worker entry: D1, and the catalogue fetched from the site and cached per isolate |
| `migrations/` | D1 schema |
| `scripts/issue-key.ts` | Issue a partner key |
| `../tests/unit/b2b-api.test.ts` | End-to-end tests over the real engine and catalogue |

## First deployment

You need the Cloudflare account that runs the site.

```bash
npx wrangler d1 create atlas-b2b
```

Put the printed id in `b2b/wrangler.toml` (`REPLACE_WITH_D1_DATABASE_ID`), then:

```bash
npm run b2b:d1:migrate
```

```bash
npm run b2b:deploy
```

`api.retroholidays.in` is created as a custom domain on the same zone. For a sandbox, repeat with
`atlas-b2b-sandbox` and `--env sandbox`.

## Adding a partner

```bash
npm run b2b:issue-key -- --partner "Acme Travel" --email ops@acme.example --margin 8
```

It prints the key once and the SQL to register it. Run the SQL:

```bash
npx wrangler d1 execute atlas-b2b --remote --env="" --config b2b/wrangler.toml --command "<the SQL it printed>"
```

Options: `--regions india,europe` limits what the partner sees; `--scopes catalogue:read` gives a map-only key;
`--per-minute` and `--per-day` set limits; `--sandbox` issues an `rh_test_` key; `--partner-id` adds a key to an
existing partner. Revoke with the `UPDATE` line it prints.

## Running it locally

```bash
npm run b2b:d1:migrate:local
```

```bash
npm run b2b:dev -- --port 8790 --var ATLAS_ORIGIN:http://localhost:3000
```

with `npm run dev` serving the catalogue on port 3000. Then, with a key from `b2b:issue-key -- --sandbox` inserted
into the local database (`wrangler d1 execute atlas-b2b --local --env="" --persist-to .wrangler/b2b ...`):

```bash
curl -H "Authorization: Bearer rh_test_..." http://localhost:8790/v1/places?q=jaipur
```

## A partner's first calls

```bash
curl -H "Authorization: Bearer $KEY" "https://api.retroholidays.in/v1/places.geojson?region=india"
```

```bash
curl -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -H "Idempotency-Key: ACME-1" \
  -X POST https://api.retroholidays.in/v1/quotes \
  -d '{"places":["jaipur","udaipur"],"nights":6,"startDate":"2027-02-03","travellers":{"adults":2},"reference":"ACME-1"}'
```
