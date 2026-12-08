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

## Deploy (free options)

Any host that runs a Dockerfile works (`PORT` is honoured). Keep **one instance and one worker process**:
pacing and the breaker are in-memory, and Google throttles per IP, so scaling out makes it louder, not faster.
Set `FLI_TOKEN` (`openssl rand -hex 32`) on the host, then in `workers/api`:

```bash
npx wrangler secret put FLI_URL     # https://<your-service-host>
npx wrangler secret put FLI_TOKEN   # the same token
```

Free tiers change often; the notes below are from each provider's docs or reports as of December 2026, so
check the signup page before relying on one. The question that matters is **what happens when the service is
idle**, because the Worker waits 12 seconds for an answer.

| Host | Idle behaviour | Fits the 12 s wait? | Watch out for |
| --- | --- | --- | --- |
| [Koyeb](https://www.koyeb.com/docs/run-and-scale/scale-to-zero) free instance | sleeps after 1 h idle; wakes in 1 to 5 s | **Yes** | One free service, 512 MB. Secondary sources say a card hold is now required; verify. |
| [Render](https://render.com/docs/free) free web service | sleeps after 15 min idle; wakes in about 1 min | No: the first search after idle falls back to SerpApi | 750 free hours a month; may restart at any time. |
| [Google Cloud Run](https://cloud.google.com/run/pricing) | scales to zero; cold start of a few seconds | Yes | Free allowance (2 M requests a month) is tied to a billing account, so it needs a card. Stay inside the allowance and it costs nothing. |
| [Oracle Always Free](https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm) VM | always on | Yes | Idle instances may be reclaimed; reports of capacity errors and reduced limits. Most setup work. |
| A machine you already run, behind a free Cloudflare Tunnel | always on | Yes | You keep it running. A home or office IP may be throttled less than a data-centre one (untested). |

On a host that sleeps, the Worker handles the cold start: a timeout or error marks the service down for two
minutes and sends a wake-up ping to `/health`, so one search per wake-up goes to SerpApi and the next
window finds the service awake.

## Known limits

- It reads Google's internal endpoint. Google can change or block it; the Worker's fallback to SerpApi is what
  keeps quotes working when that happens. Watch `fli service unavailable` in the Worker logs.
- A single data-centre IP gets a CAPTCHA if hit hard (reproduced while testing). The Worker's 2-hour cache,
  the per-IP limit and `FLI_DAILY_LIMIT` keep traffic low; if blocks persist, put a proxy in front.
- Errors seen in testing were always *too high* fares, never too low, so a wrong fare costs a sale, not margin.
- `app.py` calls `SearchFlights._fetch_flights`, which is private API. `flights` is pinned and
  `tests/test_app.py::test_contract_with_installed_fli` fails if an upgrade removes it (the code then falls
  back to the public `search()`, which makes two Google requests per round trip).
