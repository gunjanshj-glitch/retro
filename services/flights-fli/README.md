# flights-fli

Free Google Flights fares for the Atlas Worker, using [`fli`](https://github.com/punitarani/fli) (MIT).
The Worker is TypeScript on Cloudflare and cannot run a Python library with a compiled HTTP client, so this
small service does it and answers in SerpApi's response shape. The Worker's routing is in
`workers/api/src/live-rates.ts` (`flightFare`).

## What it is for, and what it is not

| Search | Source |
| --- | --- |
| Economy, round trip or one way | **this service first**, then SerpApi if it cannot answer |
| Business, premium economy, first | SerpApi (this service refuses with 400) |
| Open-jaw / multi-city | SerpApi |

Why economy only: in a 10-route comparison against the Google Flights page, `fli` matched on economy but was
wrong on business round trips (and its own docs say Google often returns no price for premium cabins). Do not
widen this without re-running that comparison.

## API

`GET /search?origin=DEL&destination=BKK,DMK&outbound=2027-02-10&inbound=2027-02-14` with
`Authorization: Bearer $FLI_TOKEN`. Omit `inbound` for one way. Prices are INR, per the whole party
(the Worker always sends `adults=1`).

| Status | Meaning | Worker does |
| --- | --- | --- |
| 200 | `{offers: [{price, flights: [...]}]}` | uses it |
| 400 / 404 / 422 | not priceable here / no flights / unknown airport | asks SerpApi |
| 401 / 502 / 503 / timeout | service down, misconfigured, or Google is blocking | asks SerpApi, skips this service for 10 min |

`GET /health` is unauthenticated and reports whether the circuit breaker is open.

## Configuration (environment variables)

| Variable | Default | |
| --- | --- | --- |
| `FLI_TOKEN` | none | **Required.** With it unset every search returns 503 (fails closed). |
| `FLI_MIN_INTERVAL_S` | 1.0 | Minimum gap between Google requests. |
| `FLI_MAX_CONCURRENT` | 2 | Searches in flight at once. |
| `FLI_ATTEMPTS` | 3 | Tries per search; Google errors were often transient in testing. |
| `FLI_BREAKER_FAILURES` / `FLI_BREAKER_COOLDOWN_S` | 3 / 600 | After this many failed searches in a row, stop asking Google for the cooldown. |

## Run and test

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
pytest                                   # no network; Google is mocked
FLI_TOKEN=dev uvicorn app:app --port 8099
curl -H "Authorization: Bearer dev" "localhost:8099/search?origin=MAA&destination=KUL&outbound=2027-02-25"
```

## Deploy

Any container host works; keep **one instance and one worker process** (pacing and the breaker are
in-memory, and Google throttles per IP, so scaling out makes it louder, not faster).

```bash
# Fly.io example
fly launch --no-deploy --name atlas-flights-fli
fly secrets set FLI_TOKEN=$(openssl rand -hex 32)
fly deploy
# then, in workers/api:
npx wrangler secret put FLI_URL     # https://atlas-flights-fli.fly.dev
npx wrangler secret put FLI_TOKEN   # the same token
```

## Known limits

- It reads Google's internal endpoint. Google can change or block it; the Worker's fallback to SerpApi is what
  keeps quotes working when that happens. Watch `fli service unavailable` in the Worker logs.
- A single data-centre IP gets a CAPTCHA if hit hard (reproduced while testing). The Worker's 2-hour cache,
  the per-IP limit and `FLI_DAILY_LIMIT` keep traffic low; if blocks persist, put a proxy in front.
- Errors seen in testing were always *too high* fares, never too low, so a wrong fare costs a sale, not margin.
- `app.py` calls `SearchFlights._fetch_flights`, which is private API. `flights` is pinned and
  `tests/test_app.py::test_contract_with_installed_fli` fails if an upgrade removes it (the code then falls
  back to the public `search()`, which makes two Google requests per round trip).
