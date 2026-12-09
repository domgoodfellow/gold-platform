"""Published exchange rates: what is asked of the Bank of Canada, what is recorded, what is answered.

The Bank's answer is faked over httpx and the two database calls are replaced, so this proves the
service's own decisions: only GildOps' staff ask, only CAD pairs have a rate, a rate is answered
only once it is recorded with its date and source, and an unreachable Bank leaves the recorded
rate standing with the failure reported beside it.
"""

from __future__ import annotations

from datetime import datetime

import pytest

from app.core.config import ExchangeRateSettings
from app.errors import NotFoundError, ValidationError
from app.providers.bank_of_canada import rates as bank
from app.providers.providers import MalformedAnswer, UpstreamUnavailable
from app.services import exchange_rates

SETTINGS = ExchangeRateSettings(supabase_url="http://db.test", supabase_publishable_key="pk", supabase_jwt_secret="secret")
NOON = datetime.fromisoformat("2026-12-08T12:00:00-05:00")


class _Response:
    def __init__(self, status: int, body) -> None:
        self.status_code = status
        self._body = body

    def json(self):
        if isinstance(self._body, Exception):
            raise self._body
        return self._body


class World:
    def __init__(self) -> None:
        self.staff = True
        self.bank: dict[str, object] = {
            "FXUSDCAD": {"observations": [{"d": "2026-12-04", "FXUSDCAD": {"v": "1.3850"}}, {"d": "2026-12-07", "FXUSDCAD": {"v": "1.3912"}}]},
        }
        self.bank_asked: list[str] = []
        self.recorded: dict[str, dict] = {}
        self.record_fails = False

    def get(self, url, params=None, **kwargs):
        series = url.rstrip("/").split("/")[-2]
        self.bank_asked.append(series)
        answer = self.bank.get(series)
        if isinstance(answer, Exception):
            raise answer
        if isinstance(answer, int):
            return _Response(answer, {})
        return _Response(200, answer) if answer is not None else _Response(404, {"message": "Series not found"})

    def post(self, url, **kwargs):
        assert url.endswith("/rpc/caller_operating_organization_id")
        return _Response(200, "gold-org" if self.staff else None)

    def read(self, settings, *, currency):
        return self.recorded.get(currency)

    def record(self, settings, *, currency, rate, observed_on):
        if self.record_fails:
            raise RuntimeError("record_published_exchange_rate failed: 500")
        self.recorded[currency] = {
            "base_currency": currency, "quote_currency": "CAD", "rate": rate, "observed_on": observed_on,
            "source": f"Bank of Canada FX{currency}CAD", "imported_at": "2026-12-08T17:00:00+00:00",
        }


@pytest.fixture
def world(monkeypatch):
    fake = World()
    monkeypatch.setattr(bank.httpx, "get", fake.get)
    monkeypatch.setattr(exchange_rates.httpx, "post", fake.post)
    monkeypatch.setattr(exchange_rates, "read_published_exchange_rate", fake.read)
    monkeypatch.setattr(exchange_rates, "record_published_exchange_rate", fake.record)
    return fake


def ask(base="USD", quote="CAD", now=NOON):
    return exchange_rates.current_rate(SETTINGS, token="t", base=base, quote=quote, now=now)


def test_the_newest_published_rate_is_recorded_then_answered_as_the_bank_wrote_it(world) -> None:
    answer = ask()
    assert answer == {
        "rate": {
            "base": "USD", "quote": "CAD", "rate": "1.3912", "observed_on": "2026-12-07",
            "source": "Bank of Canada FXUSDCAD", "imported_at": "2026-12-08T17:00:00+00:00",
        },
        "reason": None,
        "refresh_error": None,
    }
    # Asked the other way round, the same published rate is answered in the Bank's orientation.
    assert ask("CAD", "USD")["rate"]["base"] == "USD"


def test_a_recorded_rate_is_not_asked_for_again_within_the_hour(world) -> None:
    ask()
    world.bank_asked.clear()
    ask(now=datetime.fromisoformat("2026-12-08T12:30:00-05:00"))
    assert world.bank_asked == []
    ask(now=datetime.fromisoformat("2026-12-08T13:30:00-05:00"))
    assert world.bank_asked == ["FXUSDCAD"]


def test_todays_rate_is_never_asked_for_again(world) -> None:
    world.recorded["USD"] = {"base_currency": "USD", "quote_currency": "CAD", "rate": "1.39", "observed_on": "2026-12-08",
                             "source": "Bank of Canada FXUSDCAD", "imported_at": "2026-12-08T00:00:00+00:00"}
    ask(now=datetime.fromisoformat("2026-12-08T23:00:00-05:00"))
    assert world.bank_asked == []


def test_an_unreachable_bank_leaves_the_recorded_rate_standing_and_says_so(world) -> None:
    world.recorded["USD"] = {"base_currency": "USD", "quote_currency": "CAD", "rate": "1.3850", "observed_on": "2026-12-01",
                             "source": "Bank of Canada FXUSDCAD", "imported_at": "2026-12-01T21:00:00+00:00"}
    world.bank["FXUSDCAD"] = 503
    answer = ask()
    assert answer["rate"]["observed_on"] == "2026-12-01"
    assert "could not answer" in answer["refresh_error"]


def test_with_nothing_recorded_and_no_bank_there_is_no_rate(world) -> None:
    world.bank["FXUSDCAD"] = 503
    assert ask() == {"rate": None, "reason": "unavailable", "refresh_error": "The Bank of Canada could not answer now (503)."}


def test_a_rate_that_could_not_be_recorded_is_not_answered(world) -> None:
    world.record_fails = True
    answer = ask()
    assert answer["rate"] is None and answer["reason"] == "unavailable"
    assert answer["refresh_error"] == "The Bank of Canada's rate could not be recorded."


def test_a_pair_without_the_canadian_dollar_has_no_published_rate(world) -> None:
    assert ask("USD", "EUR") == {"rate": None, "reason": "not_published", "refresh_error": None}
    assert world.bank_asked == []


def test_a_currency_the_bank_does_not_publish_has_no_rate(world) -> None:
    assert ask("XAF", "CAD")["reason"] == "not_published"


def test_only_gildops_staff_may_ask_and_only_for_real_pairs(world) -> None:
    with pytest.raises(ValidationError):
        ask("USD", "USD")
    with pytest.raises(ValidationError):
        ask("dollars", "CAD")
    world.staff = False
    with pytest.raises(NotFoundError):
        ask()
    assert world.bank_asked == []


def test_the_bank_adapter_skips_observations_without_a_value_and_refuses_nonsense(world) -> None:
    world.bank["FXEURCAD"] = {"observations": [{"d": "2026-12-07", "FXEURCAD": {"v": "1.6012"}}, {"d": "2026-12-08", "FXEURCAD": {"v": ""}}]}
    assert bank.latest_rate("EUR") == {"currency": "EUR", "series": "FXEURCAD", "rate": "1.6012", "observed_on": "2026-12-07"}
    world.bank["FXGBPCAD"] = {"observations": []}
    with pytest.raises(MalformedAnswer):
        bank.latest_rate("GBP")
    world.bank["FXJPYCAD"] = bank.httpx.ConnectError("down")
    with pytest.raises(UpstreamUnavailable):
        bank.latest_rate("JPY")
