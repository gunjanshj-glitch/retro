import os
import sys
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace as NS

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
os.environ["FLI_TOKEN"] = "secret"
os.environ["FLI_MIN_INTERVAL_S"] = "0"
os.environ["FLI_RETRY_DELAY_S"] = "0"

import app as svc  # noqa: E402

client = TestClient(svc.app)
AUTH = {"Authorization": "Bearer secret"}
D1 = (datetime.now(timezone.utc) + timedelta(days=40)).strftime("%Y-%m-%d")
D2 = (datetime.now(timezone.utc) + timedelta(days=45)).strftime("%Y-%m-%d")
Q = {"origin": "DEL", "destination": "BOM", "outbound": D1, "inbound": D2}


def row(price, code="_6E", num="353", dep="DEL", arr="BOM", t1=(2027, 2, 10, 5, 0), t2=(2027, 2, 10, 7, 25)):
    leg = NS(airline=NS(name=code, value="IndiGo"), flight_number=num, departure_airport=NS(name=dep),
             arrival_airport=NS(name=arr), departure_datetime=datetime(*t1), arrival_datetime=datetime(*t2))
    return NS(price=price, legs=[leg])


@pytest.fixture(autouse=True)
def reset(monkeypatch):
    svc.gate = svc.Gate()
    yield


def test_requires_token():
    assert client.get("/search", params=Q).status_code == 401
    assert client.get("/search", params=Q, headers={"Authorization": "Bearer nope"}).status_code == 401


def test_fails_closed_without_configured_token(monkeypatch):
    monkeypatch.delenv("FLI_TOKEN")
    assert client.get("/search", params=Q, headers=AUTH).status_code == 503


@pytest.mark.parametrize("bad", [
    {"cabin": "business"}, {"cabin": "premium-economy"}, {"origin": "delhi"}, {"destination": "BOM,"},
    {"outbound": "10-02-2027"}, {"outbound": "2020-01-01"}, {"inbound": D1},
])
def test_rejects_what_it_cannot_price_well(bad):
    assert client.get("/search", params={**Q, **bad}, headers=AUTH).status_code == 400


def test_returns_serpapi_shaped_offers_cheapest_first(monkeypatch):
    monkeypatch.setattr(svc, "fetch_rows", lambda *a: [row(15000, num="1"), row(12154), row(None), row(0)])
    r = client.get("/search", params=Q, headers=AUTH)
    assert r.status_code == 200
    offers = r.json()["offers"]
    assert [o["price"] for o in offers] == [12154, 15000]  # unpriced rows dropped
    leg = offers[0]["flights"][0]
    # The Worker's low-cost check reads the IATA code from the front of the flight number.
    assert leg["flight_number"] == "6E 353"
    assert leg["departure_airport"] == {"id": "DEL", "time": "2027-02-10 05:00"}
    assert leg["arrival_airport"]["id"] == "BOM"


def test_no_priced_flights_is_404(monkeypatch):
    monkeypatch.setattr(svc, "fetch_rows", lambda *a: [row(None)])
    assert client.get("/search", params=Q, headers=AUTH).status_code == 404


def test_unknown_airport_is_422():
    r = client.get("/search", params={**Q, "destination": "ZZZ"}, headers=AUTH)
    assert r.status_code == 422


def test_retries_a_transient_failure(monkeypatch):
    calls = {"n": 0}

    def flaky(*a):
        calls["n"] += 1
        if calls["n"] < 3:
            raise RuntimeError("Google answered with an ErrorResponse")
        return [row(12154)]

    monkeypatch.setattr(svc, "fetch_rows", flaky)
    assert client.get("/search", params=Q, headers=AUTH).status_code == 200
    assert calls["n"] == 3


def test_breaker_opens_after_repeated_failures_then_refuses_fast(monkeypatch):
    calls = {"n": 0}

    def down(*a):
        calls["n"] += 1
        raise RuntimeError("blocked")

    monkeypatch.setattr(svc, "fetch_rows", down)
    for _ in range(svc.BREAKER_FAILURES):
        assert client.get("/search", params=Q, headers=AUTH).status_code == 502
    before = calls["n"]
    r = client.get("/search", params=Q, headers=AUTH)
    assert r.status_code == 503 and "Retry-After" in r.headers
    assert calls["n"] == before  # no Google request while cooling down


def test_no_flights_does_not_trip_the_breaker(monkeypatch):
    monkeypatch.setattr(svc, "fetch_rows", lambda *a: [])
    for _ in range(svc.BREAKER_FAILURES + 2):
        assert client.get("/search", params=Q, headers=AUTH).status_code == 404


def test_contract_with_installed_fli():
    """The private call we rely on still exists, and the enum has the airports the catalogue uses."""
    from fli.models import Airport
    from fli.search import SearchFlights

    assert callable(getattr(SearchFlights, "_fetch_flights", None))
    for code in "DEL BOM BLR CCU GAU IXB IMF BKK DMK SIN DPS".split():
        assert hasattr(Airport, code), code
