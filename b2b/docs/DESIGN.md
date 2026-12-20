# Retro Holidays B2B API: design

**Status:** v1 built in this folder; not yet deployed (needs a Cloudflare account, a D1 database and the first
partner keys; see `b2b/README.md`).

## 1. What it is for

Travel agents, OTAs and corporate travel desks ("partners") plug the Retro Holidays catalogue and quotation engine
into their own products:

1. **Browse:** fetch every destination the agency sells, or those in a region or country, with coordinates, so the
   partner can draw a map and a picker in their own app.
2. **Learn:** fetch one destination's details: best months, usual length, the outings planned there (sights,
   durations), the published packages it is part of.
3. **Quote:** send a trip (places, nights, dates, travellers, hotel level) and receive the same priced, day-by-day
   quotation the Retro planner builds: stays, transfers, outings, line items, a **trade price** (what the partner
   pays Retro) and a **suggested retail price**.
4. **Keep and hand over:** fetch a quote again by id, and send it to the Retro team as a booking request.

## 2. Why a separate application

| | Consumer site (`workers/web`, `workers/api`) | B2B API (`b2b/`) |
| --- | --- | --- |
| Who calls it | Browsers on retroholidays.in | Partners' servers |
| Where the engine runs | In the browser | On the server (the partner has no engine) |
| Identity | Accounts, cookies, OAuth | API keys per partner |
| Pricing shown | Retail, floored to the published package | Trade price + suggested retail; no consumer floor |
| Limits | Per-visitor, light | Per-key quotas, usage metering |
| Release cadence | With the site | Versioned (`/v1`), changed only compatibly |

So it is its own Cloudflare Worker (`atlas-b2b`) with its own D1 database (`atlas-b2b`), its own hostname
(`api.retroholidays.in`), its own keys and its own deploy. It shares only two things with the site, both read-only:

* **The engine:** `packages/core/atlas/engine`, imported at build time. The same request yields the same quotation as
  the planner, by construction.
* **The compiled catalogue:** `core.json`, `routes.json`, `visa.json` and `destinations/<slug>.json`, fetched from the
  site's static assets (`ATLAS_ORIGIN`) and cached. A catalogue rebuild reaches partners on the next cache expiry
  with no B2B deploy.

A failure or deploy of the consumer API cannot affect B2B, and the other way round.

## 3. Architecture

```
 partner server ──HTTPS──► atlas-b2b (Worker, api.retroholidays.in)
                            ├─ auth: API key → partner (D1)
                            ├─ quota: per key, per minute and per day (D1 counters)
                            ├─ catalogue: fetch from ATLAS_ORIGIN, cache in isolate memory + Cache API (1h)
                            ├─ engine: generateQuotation (pure, synchronous)
                            └─ D1 atlas-b2b: partners, api_keys, quotes, booking_requests, usage
```

* **Catalogue loading.** `core.json` (≈3 MB), `routes.json` and `visa.json` load once per isolate. A quote loads only
  the destination files it needs: the requested places, the hubs they are planned from, then a second pass with any
  stop the engine added and the places worth a day trip (exactly what the planner does in
  `lib/atlas/use-quotation.ts`).
* **CPU.** A quote is ~20-60 ms of engine time (measured locally: 18 ms for one stop, more for long multi-country
  routes). The route planner tries up to `VERIFY_PLANS` orders, so long trips are the expensive case; the Worker
  runs on the paid plan's CPU limit.
* **No live rates in v1.** The consumer API's live flight and hotel searches are billed per call; partners get the
  compiled rate card (`ratesBasis: "catalogue"` in every quote). Live rates can be added per partner later.

## 4. Identity and access

* **Keys** look like `rh_live_<keyId>_<secret>` (or `rh_test_` for the sandbox environment). Only a SHA-256 hash of
  the whole key is stored. Sent as `Authorization: Bearer <key>`.
* **Partner** rows hold: name, status (`active` / `suspended`), trade margin %, allowed regions (optional),
  per-minute and per-day quotas, contact email.
* **Scopes** per key: `catalogue:read`, `quotes:write`, `bookings:write`. A map-only integration can get a
  catalogue-only key.
* **Issuing:** `npm run b2b:issue-key -- --partner "Acme Travel" --email ops@acme.example --margin 8` prints the key
  once and the SQL to insert the partner and the key hash (run it with `wrangler d1 execute`).
* **Revoking:** set `revoked_at` on the key row; it fails on the next request.

## 5. Limits and metering

* Per key: `rate_per_minute` (default 60) and `quota_per_day` (default 2,000 quotes). Catalogue reads are cheap and
  only count against the per-minute limit.
* Fixed-window counters in D1 (`usage` table, one row per key per minute bucket and per day). Over the limit:
  `429` with `Retry-After`.
* Every response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining` and `X-Request-Id`.

## 6. Pricing for partners

The engine prices a trip exactly as for a traveller, without the published-package floor (that is a consumer promise).
From its totals:

* `tradePrice = costBeforeMarkup × (1 + partner.trade_margin_pct) × (1 + salesVat)`: what the partner pays.
* `suggestedRetail = total`: what Retro would charge a traveller directly; partners use it as a ceiling.
* Line items are returned at **cost before markup** (net), so the partner can apply their own presentation.
* Every amount is INR, integer rupees. `currency` is in the response for forward compatibility.
* Each quote is valid for 7 days (`validUntil`); after that it can be fetched but not turned into a booking request.

## 7. Endpoints (v1)

All under `https://api.retroholidays.in/v1`. JSON in and out; errors are `application/problem+json`
(RFC 9457: `type`, `title`, `status`, `detail`, `errors[]`). The full contract is `b2b/openapi.yaml`.

| Method | Path | Scope | What |
| --- | --- | --- | --- |
| GET | `/health` | none | Liveness and the catalogue version in use |
| GET | `/regions` | catalogue:read | Regions and countries, with how many places each has |
| GET | `/places` | catalogue:read | Places, filterable by `region`, `country`, `q` (name search), `hasContent`; paged with `limit` and `cursor` |
| GET | `/places.geojson` | catalogue:read | The same filters, as a GeoJSON FeatureCollection for a map |
| GET | `/places/{id}` | catalogue:read | One place: summary, best months, usual nights, outings, packages it is in, nearby day trips |
| GET | `/packages` | catalogue:read | Published packages (places, nights, from-price), filterable by `region` |
| POST | `/quotes` | quotes:write | Price a trip; returns the full quotation and stores it. Honours `Idempotency-Key` |
| GET | `/quotes/{id}` | quotes:write | A stored quote (own partner only) |
| POST | `/quotes/{id}/booking-requests` | bookings:write | Hand a quote to the Retro team; returns a booking request id |
| GET | `/booking-requests/{id}` | bookings:write | Its status: `received`, `in_review`, `confirmed`, `declined` |
| GET | `/usage` | any | This key's usage today and this minute |

### `POST /v1/quotes` request

```json
{
  "places": ["jaipur", "udaipur"],
  "nights": 6,
  "startDate": "2027-02-03",
  "travellers": { "adults": 2, "childAges": [7] },
  "hotel": { "stars": "4 Star", "zone": "Central" },
  "travellerType": "family",
  "pace": "balanced",
  "mealPlan": "breakfast",
  "departureCity": "DEL",
  "nationality": "IND",
  "include": { "flights": false, "visa": false, "insurance": false },
  "transportPreference": "balanced",
  "order": ["jaipur", "udaipur"],
  "dayTrips": ["daytrip:jaipur:..."],
  "reference": "ACME-1234"
}
```

Only `places`, `nights`, `startDate` and `travellers.adults` are required; everything else has the planner's
defaults. `order` fixes the route; leave it out to get the planner's suggested route. `dayTrips` pins day trips
offered by an earlier quote. `reference` is the partner's own id, echoed back.

### `POST /v1/quotes` response (abridged)

```json
{
  "id": "q_01JH...",
  "reference": "ACME-1234",
  "createdAt": "...", "validUntil": "...",
  "ratesBasis": "catalogue",
  "currency": "INR",
  "price": { "tradePrice": 88412, "suggestedRetail": 101562, "perPersonTrade": 44206, "travellers": 2 },
  "stays": [{ "placeId": "jaipur", "name": "Jaipur", "nights": 3 }, ...],
  "route": { "order": ["jaipur", "udaipur"], "entry": "JAI", "exit": "UDR" },
  "days": [{ "day": 1, "date": "2027-02-03", "place": "Jaipur", "kind": "arrival", "notes": [...],
             "activities": [{ "title": "...", "hours": 4, "sights": [...] }] }, ...],
  "lineItems": [{ "component": "hotel", "label": "...", "detail": "...", "quantity": 3, "unit": "room-night", "netInr": 12000 }],
  "addOns": { "outings": [...], "dayTrips": [{ "id": "daytrip:...", "place": "Vaishali", "driveMinutes": 120, "netPerPersonInr": 2140 }] },
  "notices": ["..."]
}
```

## 8. Versioning and change policy

* `/v1` only grows: new fields and endpoints may appear; none are removed or change meaning. Partners must ignore
  unknown fields.
* A breaking change ships as `/v2` alongside `/v1`, with six months' notice in the changelog
  (`b2b/CHANGELOG.md`) and a `Sunset` header on `/v1`.
* Place ids (`jaipur`) are stable; a renamed place keeps its id.

## 9. Security

* TLS only; keys only in the `Authorization` header (never a query string, so they stay out of logs).
* Hashed keys; constant-time comparison; a key is shown once, at issue.
* A partner can only read its own quotes and booking requests.
* Request bodies are capped at 32 KB and validated (zod); unknown place ids are rejected with the list of bad ids.
* CORS is off by default (server-to-server). A partner that needs browser calls gets `allowed_origins` on its row.
* No personal data is required to quote. Booking requests take a lead traveller name and email, stored only in D1.

## 10. Operations

* **Deploy:** `npm run b2b:deploy` (wrangler, `b2b/wrangler.toml`). Migrations: `npm run b2b:d1:migrate`.
* **Health:** `/v1/health` reports the catalogue version; Workers observability is on.
* **Support:** every response has `X-Request-Id`; partners quote it.
* **Booking requests** land in the `booking_requests` table; v1 emails the agency inbox (`AGENCY_EMAIL`) when the
  email binding is configured, otherwise the team reads them from D1 (admin UI is a v1.1 item).

## 11. Not in v1 (next)

* Live flight and hotel rates per partner (billed upstream, so it needs a per-partner budget).
* Webhooks for booking status changes (polling `/booking-requests/{id}` in v1).
* A partner dashboard (keys, usage, quotes) on the main site's admin.
* Other currencies (convert from INR with the engine's FX table).
