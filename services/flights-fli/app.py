"""
Google Flights fares for the Atlas Worker, via the `fli` library (https://github.com/punitarani/fli).

The Worker (TypeScript, Cloudflare) cannot run `fli`: it is Python and uses a compiled HTTP client. This
small service does, and answers in the shape SerpApi uses (`price` + `flights[]`), so the Worker reads it with
the same `cheapestOffer` / `flightOffers` code it already has.

Scope, on purpose: ECONOMY, one adult, round trip or one way. Business and premium cabins return wrong or
missing prices from this source (see the Worker's routing), so they are refused here with 400 and the Worker
sends them to SerpApi instead. Every failure is a non-200; the Worker treats any non-200 as "ask SerpApi".

Google throttles scrapers by IP. This service therefore: makes ONE Google request per search (the outbound
page already carries round-trip prices), paces requests, caps concurrency, retries a transient error, and stops
asking for a while after repeated failures (circuit breaker) instead of deepening a block.
"""
from __future__ import annotations

import hmac
import logging
import os
import re
import threading
import time
from datetime import date, datetime, timezone
from typing import Any

from fastapi import Depends, FastAPI, Header, HTTPException, Query

log = logging.getLogger("flights-fli")

MIN_INTERVAL_S = float(os.environ.get("FLI_MIN_INTERVAL_S", "1.0"))  # gap between Google requests
MAX_CONCURRENT = int(os.environ.get("FLI_MAX_CONCURRENT", "2"))
ATTEMPTS = int(os.environ.get("FLI_ATTEMPTS", "3"))  # transient Google errors were common in testing
RETRY_DELAY_S = float(os.environ.get("FLI_RETRY_DELAY_S", "1.5"))
BREAKER_FAILURES = int(os.environ.get("FLI_BREAKER_FAILURES", "3"))  # consecutive failed searches
BREAKER_COOLDOWN_S = float(os.environ.get("FLI_BREAKER_COOLDOWN_S", "600"))

IATA = re.compile(r"^[A-Z]{3}$")
IATA_LIST = re.compile(r"^[A-Z]{3}(,[A-Z]{3}){0,3}$")  # up to four airports of one metro, e.g. BKK,DMK
ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

app = FastAPI(title="atlas-flights-fli", docs_url=None, redoc_url=None, openapi_url=None)


# ── auth ────────────────────────────────────────────────────────────────────
def require_token(authorization: str | None = Header(default=None)) -> None:
    expected = os.environ.get("FLI_TOKEN", "")
    if not expected:  # fail closed: an unconfigured service must not be an open scraper
        raise HTTPException(503, "service not configured")
    given = (authorization or "").removeprefix("Bearer ").strip()
    if not hmac.compare_digest(given.encode(), expected.encode()):
        raise HTTPException(401, "unauthorized")


# ── pacing and circuit breaker (in-memory; single process by design) ───────
class Gate:
    def __init__(self) -> None:
        self._sem = threading.BoundedSemaphore(MAX_CONCURRENT)
        self._lock = threading.Lock()
        self._next_slot = 0.0
        self._failures = 0
        self._open_until = 0.0

    def cooling_down(self) -> float:
        return max(0.0, self._open_until - time.monotonic())

    def record(self, ok: bool) -> None:
        with self._lock:
            if ok:
                self._failures = 0
                return
            self._failures += 1
            if self._failures >= BREAKER_FAILURES:
                self._open_until = time.monotonic() + BREAKER_COOLDOWN_S
                self._failures = 0
                log.warning("Google keeps failing; pausing requests for %.0fs", BREAKER_COOLDOWN_S)

    def pace(self) -> None:
        with self._lock:
            now = time.monotonic()
            wait = max(0.0, self._next_slot - now)
            self._next_slot = max(now, self._next_slot) + MIN_INTERVAL_S
        if wait:
            time.sleep(wait)

    def slot(self) -> threading.BoundedSemaphore:
        return self._sem


gate = Gate()


# ── fli ─────────────────────────────────────────────────────────────────────
class UnsupportedAirport(ValueError):
    pass


def _airports(codes: str):
    from fli.models import Airport

    out = []
    for c in codes.split(","):
        a = getattr(Airport, c, None)
        if a is None:
            raise UnsupportedAirport(c)
        out.append([a, 0])
    return out


def fetch_rows(origin: str, destination: str, outbound: str, inbound: str | None, adults: int) -> list[Any]:
    """The outbound page of a Google Flights search: every listed flight, each priced for the whole trip.

    Uses `_fetch_flights` (one request). If a future `fli` drops it, falls back to the public `search()`
    (two requests for a round trip) so a library upgrade degrades rather than breaks.
    """
    from fli.models import FlightSearchFilters, FlightSegment, PassengerInfo, SeatType, SortBy, TripType
    from fli.search import SearchFlights

    segments = [FlightSegment(departure_airport=_airports(origin), arrival_airport=_airports(destination), travel_date=outbound)]
    if inbound:
        segments.append(FlightSegment(departure_airport=_airports(destination), arrival_airport=_airports(origin), travel_date=inbound))
    filters = FlightSearchFilters(
        trip_type=TripType.ROUND_TRIP if inbound else TripType.ONE_WAY,
        passenger_info=PassengerInfo(adults=adults),
        flight_segments=segments,
        seat_type=SeatType.ECONOMY,
        sort_by=SortBy.CHEAPEST,
    )
    client = SearchFlights()
    kwargs = dict(currency="INR", language="en", country="IN")
    fetch = getattr(client, "_fetch_flights", None)
    if fetch is not None:
        return fetch(filters, capture_session=False, **kwargs) or []
    found = client.search(filters, top_n=1, **kwargs) or []
    return [x[0] if isinstance(x, tuple) else x for x in found]


def to_offer(row: Any) -> dict | None:
    """One fli row → a SerpApi-shaped offer, or None if it has no price or unreadable legs."""
    price = getattr(row, "price", None)
    if not price or price <= 0 or not row.legs:
        return None
    flights = []
    for leg in row.legs:
        code = leg.airline.name.lstrip("_")  # enum member `_6E` is IATA 6E
        flights.append({
            "flight_number": f"{code} {leg.flight_number}",
            "airline": leg.airline.value,
            "departure_airport": {"id": leg.departure_airport.name, "time": leg.departure_datetime.strftime("%Y-%m-%d %H:%M")},
            "arrival_airport": {"id": leg.arrival_airport.name, "time": leg.arrival_datetime.strftime("%Y-%m-%d %H:%M")},
        })
    return {"price": int(round(price)), "flights": flights}


# ── routes ──────────────────────────────────────────────────────────────────
@app.get("/health")
def health() -> dict:
    return {"ok": True, "cooling_down_s": round(gate.cooling_down())}


@app.get("/search", dependencies=[Depends(require_token)])
def search(
    origin: str = Query(...),
    destination: str = Query(..., description="One IATA code, or up to four comma-separated"),
    outbound: str = Query(...),
    inbound: str | None = Query(default=None, description="Omit for one way"),
    cabin: str = Query(default="economy"),
    adults: int = Query(default=1, ge=1, le=9),
) -> dict:
    if cabin.lower() != "economy":
        raise HTTPException(400, "economy only")
    if not IATA.match(origin) or not IATA_LIST.match(destination):
        raise HTTPException(400, "bad airport code")
    if not ISO_DATE.match(outbound) or (inbound is not None and not ISO_DATE.match(inbound)):
        raise HTTPException(400, "bad date")
    try:
        d_out = date.fromisoformat(outbound)
        d_in = date.fromisoformat(inbound) if inbound else None
    except ValueError:
        raise HTTPException(400, "bad date") from None
    if d_out < datetime.now(timezone.utc).date() or (d_in and d_in <= d_out):
        raise HTTPException(400, "bad date")

    wait = gate.cooling_down()
    if wait:
        raise HTTPException(503, f"cooling down ({wait:.0f}s)", headers={"Retry-After": str(int(wait) + 1)})

    last: Exception | None = None
    with gate.slot():
        for attempt in range(1, ATTEMPTS + 1):
            gate.pace()
            try:
                rows = fetch_rows(origin, destination, outbound, inbound, adults)
            except UnsupportedAirport as e:
                raise HTTPException(422, f"unsupported airport {e}") from None
            except Exception as e:  # fli raises its own error types; any of them is an upstream failure
                last = e
                log.info("attempt %d/%d failed: %s: %s", attempt, ATTEMPTS, type(e).__name__, str(e)[:160])
                if attempt < ATTEMPTS:
                    time.sleep(RETRY_DELAY_S * attempt)
                continue
            offers = [o for o in (to_offer(r) for r in rows) if o]
            gate.record(True)  # Google answered; "no flights" is an answer, not a failure
            if not offers:
                raise HTTPException(404, "no priced flights")
            offers.sort(key=lambda o: o["price"])
            return {"offers": offers, "source": "fli", "currency": "INR"}

    gate.record(False)
    raise HTTPException(502, f"upstream failed: {type(last).__name__}")
