"""Managing subaccounts and numbers beneath GildOps' Twilio parent: what reaches the carrier.

Ownership is proved before every change, the parent is never managed as a subaccount, and what
comes back is what the carrier reports after the change. No response carries a credential.
"""

from __future__ import annotations

import pytest

from app.providers.providers import UpstreamRefused
from app.providers.twilio import management

PARENT = "AC" + "a" * 32
SUB = "AC" + "b" * 32
OTHER = "AC" + "c" * 32
NUMBER = "PN" + "d" * 32
CREDENTIAL = {"external_account_id": PARENT, "credential_kind": "auth_token", "secret": "parent-secret"}
HOOKS = {"voice_url": "https://api.test/voice/inbound", "status_callback": "https://api.test/voice/status"}


class _Response:
    def __init__(self, status: int, body) -> None:
        self.status_code = status
        self._body = body
        self.text = str(body)

    def json(self):
        return self._body


class Carrier:
    """One subaccount with numbers, answering the paths the module calls."""

    def __init__(self, *, owner=PARENT, status="active", numbers=None):
        self.account = {"sid": SUB, "owner_account_sid": owner, "status": status, "friendly_name": "gold-org-1", "auth_token": "sub-token"}
        self.numbers = list(numbers or [])
        self.posts: list[tuple[str, dict]] = []
        self.deletes: list[str] = []
        self.search = None
        self.available = [
            {
                "phone_number": "+14165550100",
                "friendly_name": "(416) 555-0100",
                "locality": "Toronto",
                "region": "ON",
                "rate_center": "TORONTO",
                "lata": "888",
                "iso_country": "CA",
                "address_requirements": "none",
                "capabilities": {"voice": True, "SMS": True},
            }
        ]

    def get(self, url, params=None, **kwargs):
        if url.endswith(f"/Accounts/{SUB}.json"):
            return _Response(200, self.account)
        if url.endswith("/IncomingPhoneNumbers.json"):
            return _Response(200, {"incoming_phone_numbers": self.numbers})
        if "/IncomingPhoneNumbers/" in url:
            return _Response(200, self.numbers[0])
        if url.endswith("/Keys.json"):
            return _Response(200, {"keys": [{"sid": "SK1"}]})
        if url.endswith("/Applications.json"):
            return _Response(200, {"applications": []})
        if "/Usage/Records/ThisMonth.json" in url:
            return _Response(200, {"usage_records": [{"price": "1.25", "price_unit": "usd", "start_date": "2026-11-01"}]})
        if url.endswith("/AvailablePhoneNumbers/CA.json"):
            return _Response(200, {"country_code": "CA", "subresource_uris": {"local": "...", "toll_free": "...", "national": "..."}})
        if url.endswith("/AvailablePhoneNumbers/ZZ.json") or url.endswith("/AvailablePhoneNumbers/CA/Mobile.json"):
            return _Response(404, {"code": 20404, "message": "The requested resource was not found"})
        if "/AvailablePhoneNumbers/" in url:
            self.search = (url, params)
            return _Response(200, {"available_phone_numbers": self.available})
        if url.startswith(management.PRICING):
            return _Response(
                200,
                {
                    "price_unit": "USD",
                    "phone_number_prices": [
                        {"number_type": "local", "base_price": "1.15", "current_price": "1.15"},
                        {"number_type": "toll free", "base_price": "2.15", "current_price": "2.00"},
                    ],
                },
            )
        raise AssertionError(f"unexpected GET {url}")

    def post(self, url, data=None, **kwargs):
        self.posts.append((url, data))
        if url.endswith(f"/Accounts/{SUB}.json"):
            if "Status" in data:
                self.account["status"] = data["Status"]
            if "FriendlyName" in data:
                self.account["friendly_name"] = data["FriendlyName"]
            return _Response(200, self.account)
        if url.endswith("/IncomingPhoneNumbers.json"):
            row = {
                "sid": NUMBER,
                "phone_number": data["PhoneNumber"],
                "voice_url": data["VoiceUrl"],
                "status_callback": data["StatusCallback"],
                "capabilities": {"voice": True},
            }
            self.numbers.append(row)
            return _Response(201, row)
        if "/IncomingPhoneNumbers/" in url:
            self.numbers[0].update({"voice_url": data["VoiceUrl"], "status_callback": data["StatusCallback"]})
            return _Response(200, self.numbers[0])
        raise AssertionError(f"unexpected POST {url}")

    def delete(self, url, **kwargs):
        self.deletes.append(url)
        self.numbers = [row for row in self.numbers if row["sid"] not in url]
        return _Response(204, "")


@pytest.fixture
def carrier(monkeypatch):
    def install(**kwargs):
        fake = Carrier(**kwargs)
        monkeypatch.setattr(management.accounts.httpx, "get", fake.get)
        monkeypatch.setattr(management.accounts.httpx, "post", fake.post)
        monkeypatch.setattr(management.accounts.httpx, "delete", fake.delete)
        return fake

    return install


def test_the_parent_is_never_managed_as_a_subaccount(carrier) -> None:
    fake = carrier()
    with pytest.raises(UpstreamRefused):
        management.update_subaccount(CREDENTIAL, subaccount_sid=PARENT, status="closed")
    assert fake.posts == []


def test_another_parents_subaccount_is_refused_before_anything_changes(carrier) -> None:
    fake = carrier(owner=OTHER)
    with pytest.raises(UpstreamRefused):
        management.update_subaccount(CREDENTIAL, subaccount_sid=SUB, status="suspended")
    with pytest.raises(UpstreamRefused):
        management.inspect_subaccount(CREDENTIAL, subaccount_sid=SUB)
    assert fake.posts == []


def test_a_change_returns_what_the_carrier_then_reports_and_no_token(carrier) -> None:
    carrier()
    result = management.update_subaccount(CREDENTIAL, subaccount_sid=SUB, status="suspended")
    assert result["status"] == "suspended"
    assert "sub-token" not in str(result)
    renamed = management.update_subaccount(CREDENTIAL, subaccount_sid=SUB, friendly_name="  gold-org-2 ")
    assert renamed["friendly_name"] == "gold-org-2"


def test_closing_is_final_and_repeating_it_changes_nothing(carrier) -> None:
    fake = carrier(status="closed")
    assert management.update_subaccount(CREDENTIAL, subaccount_sid=SUB, status="closed")["status"] == "closed"
    with pytest.raises(UpstreamRefused):
        management.update_subaccount(CREDENTIAL, subaccount_sid=SUB, status="active")
    assert fake.posts == []


def test_inspection_lists_what_the_subaccount_holds_without_any_secret(carrier) -> None:
    carrier(
        numbers=[
            {
                "sid": NUMBER,
                "phone_number": "+14165550100",
                "voice_url": HOOKS["voice_url"],
                "status_callback": HOOKS["status_callback"],
                "capabilities": {"voice": True, "sms": False},
            }
        ]
    )
    found = management.inspect_subaccount(CREDENTIAL, subaccount_sid=SUB)
    assert [row["phone_number"] for row in found["numbers"]] == ["+14165550100"]
    assert found["api_key_count"] == 1 and found["application_count"] == 0
    assert found["usage"] == {"amount": "1.25", "currency": "USD", "since": "2026-11-01"}
    assert "sub-token" not in str(found)


def test_a_closed_subaccount_is_inspected_without_asking_for_its_resources(carrier) -> None:
    carrier(status="closed")
    found = management.inspect_subaccount(CREDENTIAL, subaccount_sid=SUB)
    assert found["numbers"] == [] and found["usage"] is None


def test_searching_sends_the_filters_and_reads_capabilities(carrier) -> None:
    fake = carrier()
    found = management.search_numbers(CREDENTIAL, country="CA", number_type="local", area_code="416", voice=True, sms=True)
    url, params = fake.search
    assert url.endswith(f"/Accounts/{PARENT}/AvailablePhoneNumbers/CA/Local.json")
    assert params["AreaCode"] == "416" and params["VoiceEnabled"] == "true" and params["SmsEnabled"] == "true"
    assert found["offered"] is True
    row = found["numbers"][0]
    assert row["capabilities"] == {"voice": True, "sms": True, "mms": False}
    assert (row["locality"], row["region"], row["rate_center"], row["address_requirements"]) == ("Toronto", "ON", "TORONTO", "none")
    with pytest.raises(UpstreamRefused):
        management.search_numbers(CREDENTIAL, country="Canada", number_type="local")
    with pytest.raises(UpstreamRefused):
        management.search_numbers(CREDENTIAL, country="CA", number_type="premium")


def test_geographic_criteria_reach_twilio_by_its_own_names(carrier) -> None:
    fake = carrier()
    management.search_numbers(
        CREDENTIAL, country="CA", number_type="local", area_code="438", region="QC", locality="Montréal",
        postal_code="h2x", near_number="+15145550100", distance=20, contains="55", page_size=500,
    )
    _, params = fake.search
    assert params == {
        "PageSize": "50", "AreaCode": "438", "InRegion": "QC", "InLocality": "Montréal", "InPostalCode": "H2X",
        "NearNumber": "+15145550100", "Distance": "20", "Contains": "55", "VoiceEnabled": "true",
    }
    for bad in ({"area_code": "51"}, {"region": "Quebec"}, {"locality": "1 Main St; drop"}, {"near_number": "5145550100"}):
        with pytest.raises(UpstreamRefused):
            management.search_numbers(CREDENTIAL, country="CA", number_type="local", **bad)


def test_geographic_criteria_are_refused_outside_canada_and_the_united_states(carrier) -> None:
    carrier()
    with pytest.raises(UpstreamRefused, match="only in Canada and the United States"):
        management.search_numbers(CREDENTIAL, country="GB", number_type="local", region="LN")
    management.search_numbers(CREDENTIAL, country="GB", number_type="local", contains="20")


def test_a_number_lacking_a_required_capability_is_never_passed_on(carrier) -> None:
    fake = carrier()
    fake.available = [
        {"phone_number": "+15145550101", "capabilities": {"voice": True, "SMS": False}},
        {"phone_number": "+15145550102", "capabilities": {"voice": False, "SMS": True}},
        {"phone_number": "+15145550103", "capabilities": {"voice": True, "SMS": True}, "address_requirements": "strange"},
        {"phone_number": "not-a-number", "capabilities": {"voice": True, "SMS": True}},
    ]
    found = management.search_numbers(CREDENTIAL, country="CA", number_type="local", voice=True, sms=True)
    assert [row["phone_number"] for row in found["numbers"]] == ["+15145550103"]
    # Wording Twilio has not documented is read as a requirement, never as none.
    assert found["numbers"][0]["address_requirements"] == "any"


def test_an_empty_answer_is_a_successful_search_and_an_unoffered_type_is_said_so(carrier) -> None:
    fake = carrier()
    fake.available = []
    assert management.search_numbers(CREDENTIAL, country="CA", number_type="local", area_code="514") == {"offered": True, "numbers": []}
    assert management.search_numbers(CREDENTIAL, country="CA", number_type="mobile") == {"offered": False, "numbers": []}


def test_number_types_are_read_from_what_twilio_lists_for_the_country(carrier) -> None:
    carrier()
    assert management.number_types(CREDENTIAL, country="CA") == {
        "country": "CA", "offered": True, "types": ["local", "toll_free"], "other_types": ["national"],
    }
    assert management.number_types(CREDENTIAL, country="ZZ") == {"country": "ZZ", "offered": False, "types": [], "other_types": []}


def test_prices_are_mapped_to_gildops_number_types(carrier) -> None:
    carrier()
    assert management.number_prices(CREDENTIAL, country="CA") == {
        "currency": "USD",
        "prices": [
            {"number_type": "local", "base_price": "1.15", "current_price": "1.15"},
            {"number_type": "toll_free", "base_price": "2.15", "current_price": "2.00"},
        ],
    }


def test_a_number_is_bought_with_its_callbacks_and_only_into_an_active_subaccount(carrier) -> None:
    fake = carrier()
    bought = management.purchase_number(CREDENTIAL, subaccount_sid=SUB, phone_number="+14165550100", **HOOKS)
    assert bought["voice_url"] == HOOKS["voice_url"] and bought["status_callback"] == HOOKS["status_callback"]
    url, form = fake.posts[-1]
    assert url.endswith(f"/Accounts/{SUB}/IncomingPhoneNumbers.json")
    assert form["VoiceMethod"] == "POST" and form["StatusCallbackMethod"] == "POST"

    with pytest.raises(UpstreamRefused):
        management.purchase_number(
            CREDENTIAL, subaccount_sid=SUB, phone_number="+14165550100", voice_url="http://insecure.test", status_callback=HOOKS["status_callback"]
        )
    with pytest.raises(UpstreamRefused):
        management.purchase_number(CREDENTIAL, subaccount_sid=SUB, phone_number="416-555-0100", **HOOKS)

    carrier(status="suspended")
    with pytest.raises(UpstreamRefused):
        management.purchase_number(CREDENTIAL, subaccount_sid=SUB, phone_number="+14165550101", **HOOKS)


def test_callbacks_are_set_and_read_back(carrier) -> None:
    carrier(numbers=[{"sid": NUMBER, "phone_number": "+14165550100", "voice_url": "https://elsewhere.test", "status_callback": None, "capabilities": {}}])
    configured = management.configure_number(CREDENTIAL, subaccount_sid=SUB, number_sid=NUMBER, **HOOKS)
    assert configured["voice_url"] == HOOKS["voice_url"]


def test_a_release_is_confirmed_by_the_number_being_gone(carrier) -> None:
    fake = carrier(numbers=[{"sid": NUMBER, "phone_number": "+14165550100", "capabilities": {}}])
    assert management.release_number(CREDENTIAL, subaccount_sid=SUB, number_sid=NUMBER) == {"released": True}
    assert fake.deletes and fake.numbers == []
    # Releasing again is safe: the carrier's 404 is not an error.
    assert management.release_number(CREDENTIAL, subaccount_sid=SUB, number_sid=NUMBER) == {"released": True}


def test_a_release_the_carrier_did_not_carry_out_is_refused(carrier, monkeypatch) -> None:
    fake = carrier(numbers=[{"sid": NUMBER, "phone_number": "+14165550100", "capabilities": {}}])
    monkeypatch.setattr(management.accounts.httpx, "delete", lambda url, **k: _Response(204, ""))
    with pytest.raises(UpstreamRefused):
        management.release_number(CREDENTIAL, subaccount_sid=SUB, number_sid=NUMBER)
    assert fake.numbers


def test_every_operation_is_registered_for_dispatch() -> None:
    for name in (
        "inspect_subaccount", "update_subaccount", "number_types", "search_numbers", "number_prices",
        "purchase_number", "configure_number", "release_number", "verify", "find_subaccounts",
    ):
        assert name in management.OPERATIONS
