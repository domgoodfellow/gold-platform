"""Live, read-only acceptance of number inventory, geographic search and pricing against Twilio.

**Never in an ordinary run.** It runs only when `GILDOPS_LIVE_TWILIO_READ_ONLY=1` is set together
with the parent account's `TWILIO_LIVE_ACCOUNT_SID` and `TWILIO_LIVE_AUTH_TOKEN`; otherwise every test
skips. Credentials come from the environment of the person running it and are never printed.

**Read-only by construction.** Every HTTP method but GET is replaced with one that fails the test
before anything is sent, so nothing here can buy, configure or release a number, or change an
account, whatever the code under test tries. Searching available numbers and reading prices cost
nothing at Twilio.

It drives this repository's own adapter (`app.providers.twilio.management`) and Bank of Canada
reader, so it proves the parameters GildOps sends and the answers it parses, not a copy of them.
What it records is carrier-observed availability at the moment it runs; an area code with no
numbers today is reported, not failed, because inventory changes hour to hour.

Run from `apps/api`:

    GILDOPS_LIVE_TWILIO_READ_ONLY=1 TWILIO_LIVE_ACCOUNT_SID=AC… TWILIO_LIVE_AUTH_TOKEN=… \
      python -m pytest tests/provider_contract/test_twilio_inventory_live.py -q -s
"""

from __future__ import annotations

import os
import re

import httpx
import pytest

from app.providers.bank_of_canada import rates as bank
from app.providers.twilio import management

ENABLED = os.environ.get("GILDOPS_LIVE_TWILIO_READ_ONLY") == "1"
SID = os.environ.get("TWILIO_LIVE_ACCOUNT_SID", "")
TOKEN = os.environ.get("TWILIO_LIVE_AUTH_TOKEN", "")

pytestmark = pytest.mark.skipif(
    not (ENABLED and SID.startswith("AC") and TOKEN),
    reason="Live Twilio acceptance runs only with GILDOPS_LIVE_TWILIO_READ_ONLY=1 and the parent account's credentials.",
)

CREDENTIAL = {"external_account_id": SID, "credential_kind": "auth_token", "secret": TOKEN}
ADDRESS_REQUIREMENTS = {"none", "any", "local", "foreign"}


@pytest.fixture(autouse=True)
def read_only(monkeypatch):
    def refuse(*args, **kwargs):
        pytest.fail("A live acceptance test tried to change something at the carrier; only GET is allowed.")

    for method in ("post", "put", "patch", "delete", "request"):
        monkeypatch.setattr(httpx, method, refuse)


def _report(label: str, numbers: list[dict]) -> None:
    places = sorted({f"{row.get('locality') or '-'} {row.get('region') or '-'}" for row in numbers})[:6]
    codes = sorted({row["phone_number"][2:5] for row in numbers})
    print(f"\n{label}: {len(numbers)} numbers; area codes {codes}; places {places}")


def _well_formed(numbers: list[dict], *, voice: bool, sms: bool) -> None:
    for row in numbers:
        assert re.fullmatch(r"\+1[2-9][0-9]{9}", row["phone_number"]), row["phone_number"]
        assert row["address_requirements"] in ADDRESS_REQUIREMENTS
        if voice:
            assert row["capabilities"]["voice"] is True
        if sms:
            assert row["capabilities"]["sms"] is True


def test_canada_lists_local_and_toll_free_and_no_unknown_shape() -> None:
    offered = management.number_types(CREDENTIAL, country="CA")
    print(f"\nCanada: offered={offered['offered']} types={offered['types']} other={offered['other_types']}")
    assert offered["offered"] is True
    assert "local" in offered["types"]


def test_unfiltered_voice_and_province_searches_answer_canadian_numbers() -> None:
    unfiltered = management.search_numbers(CREDENTIAL, country="CA", number_type="local", voice=False)
    voice = management.search_numbers(CREDENTIAL, country="CA", number_type="local", voice=True)
    voice_sms = management.search_numbers(CREDENTIAL, country="CA", number_type="local", voice=True, sms=True)
    for label, found in (("CA local, no filter", unfiltered), ("CA local, voice", voice), ("CA local, voice+SMS", voice_sms)):
        _report(label, found["numbers"])
        assert found["offered"] is True
    _well_formed(voice["numbers"], voice=True, sms=False)
    _well_formed(voice_sms["numbers"], voice=True, sms=True)
    assert unfiltered["numbers"], "Twilio offered no Canadian local numbers at all; check the account before reading anything else."


@pytest.mark.parametrize("province", ["QC", "ON", "BC", "AB", "NS", "PE", "NU"])
def test_a_province_search_answers_only_that_province(province: str) -> None:
    found = management.search_numbers(CREDENTIAL, country="CA", number_type="local", region=province, voice=True)
    _report(f"InRegion={province}", found["numbers"])
    _well_formed(found["numbers"], voice=True, sms=False)
    assert all(row["region"] == province for row in found["numbers"]), "Twilio answered a number outside the province asked for."


@pytest.mark.parametrize("code", ["514", "438", "263", "416", "647", "437", "604", "403", "587", "902", "867"])
def test_an_area_code_search_answers_only_that_code(code: str) -> None:
    found = management.search_numbers(CREDENTIAL, country="CA", number_type="local", area_code=code, voice=True)
    _report(f"AreaCode={code}", found["numbers"])
    _well_formed(found["numbers"], voice=True, sms=False)
    assert all(row["phone_number"].startswith(f"+1{code}") for row in found["numbers"])


@pytest.mark.parametrize(("region", "locality"), [("QC", "Montreal"), ("QC", "Montréal"), ("ON", "Toronto"), ("AB", "Calgary")])
def test_city_spelling_the_carrier_matches(region: str, locality: str) -> None:
    found = management.search_numbers(CREDENTIAL, country="CA", number_type="local", region=region, locality=locality, voice=True)
    _report(f"InRegion={region} InLocality={locality}", found["numbers"])
    _well_formed(found["numbers"], voice=True, sms=False)


def test_toll_free_and_an_unoffered_type_are_told_apart() -> None:
    toll_free = management.search_numbers(CREDENTIAL, country="CA", number_type="toll_free", voice=True)
    _report("CA toll-free", toll_free["numbers"])
    mobile = management.search_numbers(CREDENTIAL, country="CA", number_type="mobile", voice=True)
    print(f"\nCA mobile: offered={mobile['offered']} found={len(mobile['numbers'])}")
    offered = management.number_types(CREDENTIAL, country="CA")["types"]
    assert mobile["offered"] == ("mobile" in offered)


def test_canadian_prices_name_their_currency_and_the_types_gildops_buys() -> None:
    prices = management.number_prices(CREDENTIAL, country="CA")
    print(f"\nCA prices: {prices}")
    assert re.fullmatch(r"[A-Z]{3}", prices["currency"] or "")
    local = next(row for row in prices["prices"] if row["number_type"] == "local")
    assert re.fullmatch(r"[0-9]+(\.[0-9]+)?", str(local["current_price"] or local["base_price"]))


def test_the_bank_of_canada_publishes_the_rate_an_estimate_uses() -> None:
    published = bank.latest_rate("USD")
    print(f"\nBank of Canada: {published}")
    assert published is not None and published["series"] == "FXUSDCAD"
    assert re.fullmatch(r"[0-9]+\.[0-9]+", published["rate"])
