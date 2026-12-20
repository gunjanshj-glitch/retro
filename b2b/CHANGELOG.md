# B2B API changelog

`/v1` only grows: fields and endpoints may be added; none are removed or change meaning. Breaking changes ship as
`/v2` with six months' notice here and a `Sunset` header on `/v1`.

## 1.0.0 (2026-12-21)

* Catalogue: `GET /regions`, `/places`, `/places.geojson`, `/places/{id}`, `/packages`.
* Quotes: `POST /quotes` (with `Idempotency-Key`), `GET /quotes/{id}`; trade price and suggested retail; day trips
  offered as add-ons and pinned with `dayTrips`.
* Booking requests: `POST /quotes/{id}/booking-requests`, `GET /booking-requests/{id}`.
* API keys with scopes; per-minute and per-day limits; problem+json errors; `X-Request-Id` on every response.
