"""Managing the subaccounts beneath GildOps' Twilio parent account, and their phone numbers.

**Every operation proves ownership before it acts.** A subaccount is addressed by the identifier a
caller names, so each one first reads it with the parent's credential and refuses anything the
parent does not own. The parent itself is never renamed, suspended or closed from here.

**What comes back is what Twilio now reports**, read again after each change, so a caller records
the carrier's observed state and never the state it asked for. Nothing here returns an Auth Token
or an API key secret.

Phone numbers are bought into, configured in and released from one subaccount. The number's voice
webhooks point at this repository's own `apps/api`, named by the caller.
"""

from __future__ import annotations

import re

import httpx

from app.providers.providers import UpstreamRefused
from app.providers.twilio import accounts
from app.providers.twilio.accounts import _auth, _delete, _get, _post, account_row

_ACCOUNT = re.compile(r"^AC[0-9a-fA-F]{32}$")
_NUMBER = re.compile(r"^PN[0-9a-fA-F]{32}$")
_E164 = re.compile(r"^\+[1-9][0-9]{7,14}$")
_COUNTRY = re.compile(r"^[A-Z]{2}$")
_STATUSES = {"active", "suspended", "closed"}
# GildOps' number types, and the path segment and pricing name Twilio gives each.
_TYPES = {"local": ("Local", "local"), "mobile": ("Mobile", "mobile"), "toll_free": ("TollFree", "toll free")}
PRICING = "https://pricing.twilio.com/v1"


def _subaccount(credential: dict, sid: object) -> dict:
    """The subaccount `sid`, read with the parent's credential, or a refusal if it is not the parent's."""
    if not isinstance(sid, str) or not _ACCOUNT.match(sid):
        raise UpstreamRefused("That is not a subaccount identifier.")
    parent = credential["external_account_id"]
    if sid == parent:
        raise UpstreamRefused("The parent account is not managed as a subaccount.")
    body = _get(credential, f"/Accounts/{sid}.json")
    if body.get("owner_account_sid") != parent:
        raise UpstreamRefused("That subaccount does not belong to this account.")
    return body


def _number_row(row: dict) -> dict:
    capabilities = row.get("capabilities") or {}
    return {
        "sid": row.get("sid"),
        "phone_number": row.get("phone_number"),
        "friendly_name": row.get("friendly_name"),
        "voice_url": row.get("voice_url"),
        "status_callback": row.get("status_callback"),
        "capabilities": {
            "voice": bool(capabilities.get("voice")),
            "sms": bool(capabilities.get("sms")),
            "mms": bool(capabilities.get("mms")),
        },
        "date_created": row.get("date_created"),
    }


def _numbers(credential: dict, sid: str) -> list[dict]:
    body = _get(credential, f"/Accounts/{sid}/IncomingPhoneNumbers.json", {"PageSize": "1000"})
    if body.get("next_page_uri"):
        raise UpstreamRefused("This subaccount holds more numbers than one read returns.")
    return [_number_row(row) for row in body.get("incoming_phone_numbers", [])]


def _count(credential: dict, path: str, key: str) -> int:
    body = _get(credential, path, {"PageSize": "1000"})
    return len(body.get(key, []))


def _usage(credential: dict, sid: str) -> dict | None:
    """This month's total charge in the subaccount, or `None` when Twilio does not say."""
    try:
        body = _get(credential, f"/Accounts/{sid}/Usage/Records/ThisMonth.json", {"Category": "totalprice"})
    except UpstreamRefused:
        return None
    rows = body.get("usage_records") or []
    if not rows:
        return None
    row = rows[0]
    return {"amount": row.get("price"), "currency": (row.get("price_unit") or "").upper() or None, "since": row.get("start_date")}


def inspect_subaccount(credential: dict, *, subaccount_sid: str) -> dict:
    """One subaccount with what lives in it: its numbers, how many keys and applications, its usage."""
    body = _subaccount(credential, subaccount_sid)
    closed = body.get("status") == "closed"
    return {
        "subaccount": account_row(body),
        # A closed subaccount's resources are gone with it, and Twilio refuses to list them.
        "numbers": [] if closed else _numbers(credential, subaccount_sid),
        "api_key_count": 0 if closed else _count(credential, f"/Accounts/{subaccount_sid}/Keys.json", "keys"),
        "application_count": 0
        if closed
        else _count(credential, f"/Accounts/{subaccount_sid}/Applications.json", "applications"),
        "usage": None if closed else _usage(credential, subaccount_sid),
    }


def update_subaccount(credential: dict, *, subaccount_sid: str, friendly_name: str | None = None, status: str | None = None) -> dict:
    """Rename, suspend, reactivate or close one subaccount, and return what Twilio then reports."""
    current = _subaccount(credential, subaccount_sid)
    form: dict[str, str] = {}
    if friendly_name is not None:
        name = friendly_name.strip()
        if not 1 <= len(name) <= 64:
            raise UpstreamRefused("A subaccount name is 1 to 64 characters.")
        form["FriendlyName"] = name
    if status is not None:
        if status not in _STATUSES:
            raise UpstreamRefused(f"Unsupported subaccount status: {status}")
        if current.get("status") == "closed":
            # Closing is final at Twilio; there is nothing to change and nothing to repeat.
            if status == "closed" and friendly_name is None:
                return account_row(current)
            raise UpstreamRefused("That subaccount is closed; Twilio does not reopen it.")
        if current.get("status") != status:
            form["Status"] = status
    if form:
        _post(credential, f"/Accounts/{subaccount_sid}.json", form)
    return account_row(_get(credential, f"/Accounts/{subaccount_sid}.json"))


def search_numbers(
    credential: dict,
    *,
    country: str,
    number_type: str,
    area_code: str | None = None,
    contains: str | None = None,
    voice: bool = True,
    sms: bool = False,
) -> list[dict]:
    """Numbers Twilio offers to buy, as `{phone_number, friendly_name, locality, region, capabilities}`."""
    if not isinstance(country, str) or not _COUNTRY.match(country):
        raise UpstreamRefused("A country is its two-letter code.")
    if number_type not in _TYPES:
        raise UpstreamRefused(f"Unsupported number type: {number_type}")
    params: dict[str, str] = {"PageSize": "30"}
    if area_code:
        if not re.fullmatch(r"[0-9]{2,4}", str(area_code)):
            raise UpstreamRefused("An area code is 2 to 4 digits.")
        params["AreaCode"] = str(area_code)
    if contains:
        if not re.fullmatch(r"[0-9*]{2,10}", str(contains)):
            raise UpstreamRefused("A number pattern is 2 to 10 digits.")
        params["Contains"] = str(contains)
    if voice:
        params["VoiceEnabled"] = "true"
    if sms:
        params["SmsEnabled"] = "true"
    parent = credential["external_account_id"]
    segment = _TYPES[number_type][0]
    body = _get(credential, f"/Accounts/{parent}/AvailablePhoneNumbers/{country}/{segment}.json", params)
    found = []
    for row in body.get("available_phone_numbers", []):
        capabilities = row.get("capabilities") or {}
        found.append(
            {
                "phone_number": row.get("phone_number"),
                "friendly_name": row.get("friendly_name"),
                "locality": row.get("locality"),
                "region": row.get("region"),
                "capabilities": {
                    "voice": bool(capabilities.get("voice")),
                    "sms": bool(capabilities.get("SMS", capabilities.get("sms"))),
                    "mms": bool(capabilities.get("MMS", capabilities.get("mms"))),
                },
            }
        )
    return found


def number_prices(credential: dict, *, country: str) -> dict:
    """What Twilio charges each month for each number type in one country."""
    if not isinstance(country, str) or not _COUNTRY.match(country):
        raise UpstreamRefused("A country is its two-letter code.")
    try:
        response = httpx.get(f"{PRICING}/PhoneNumbers/Countries/{country}", auth=_auth(credential), timeout=15.0)
    except httpx.HTTPError as failure:
        raise UpstreamRefused(f"Twilio could not be reached: {type(failure).__name__}") from failure
    body = accounts._parse(response)
    names = {pricing: key for key, (_, pricing) in _TYPES.items()}
    prices = []
    for row in body.get("phone_number_prices", []):
        key = names.get(str(row.get("number_type", "")).lower())
        if key:
            prices.append({"number_type": key, "base_price": row.get("base_price"), "current_price": row.get("current_price")})
    return {"currency": (body.get("price_unit") or "").upper() or None, "prices": prices}


def _callbacks(voice_url: object, status_callback: object) -> dict[str, str]:
    for value in (voice_url, status_callback):
        if not isinstance(value, str) or not value.startswith("https://"):
            raise UpstreamRefused("Number callbacks must be HTTPS addresses.")
    return {
        "VoiceUrl": voice_url,
        "VoiceMethod": "POST",
        "StatusCallback": status_callback,
        "StatusCallbackMethod": "POST",
    }


def purchase_number(credential: dict, *, subaccount_sid: str, phone_number: str, voice_url: str, status_callback: str) -> dict:
    """Buy one number into one subaccount, with its voice callbacks set in the same request."""
    current = _subaccount(credential, subaccount_sid)
    if current.get("status") != "active":
        raise UpstreamRefused(f"That subaccount is {current.get('status')}; numbers are bought only into an active one.")
    if not isinstance(phone_number, str) or not _E164.match(phone_number):
        raise UpstreamRefused("A phone number is written in international form, such as +14165550142.")
    form = {"PhoneNumber": phone_number, **_callbacks(voice_url, status_callback)}
    return _number_row(_post(credential, f"/Accounts/{subaccount_sid}/IncomingPhoneNumbers.json", form))


def configure_number(credential: dict, *, subaccount_sid: str, number_sid: str, voice_url: str, status_callback: str) -> dict:
    """Point one number's voice callbacks at GildOps, and return what Twilio then holds."""
    _subaccount(credential, subaccount_sid)
    if not isinstance(number_sid, str) or not _NUMBER.match(number_sid):
        raise UpstreamRefused("That is not a phone number identifier.")
    path = f"/Accounts/{subaccount_sid}/IncomingPhoneNumbers/{number_sid}.json"
    _post(credential, path, _callbacks(voice_url, status_callback))
    return _number_row(_get(credential, path))


def release_number(credential: dict, *, subaccount_sid: str, number_sid: str) -> dict:
    """Release one number from one subaccount. Released means Twilio no longer finds it there."""
    _subaccount(credential, subaccount_sid)
    if not isinstance(number_sid, str) or not _NUMBER.match(number_sid):
        raise UpstreamRefused("That is not a phone number identifier.")
    path = f"/Accounts/{subaccount_sid}/IncomingPhoneNumbers/{number_sid}.json"
    _delete(credential, path)
    still = any(row["sid"] == number_sid for row in _numbers(credential, subaccount_sid))
    if still:
        raise UpstreamRefused("Twilio still lists that number in the subaccount.")
    return {"released": True}


OPERATIONS = {
    **accounts.OPERATIONS,
    "inspect_subaccount": lambda credential, args: inspect_subaccount(credential, subaccount_sid=args["subaccount_sid"]),
    "update_subaccount": lambda credential, args: update_subaccount(
        credential,
        subaccount_sid=args["subaccount_sid"],
        friendly_name=args.get("friendly_name"),
        status=args.get("status"),
    ),
    "search_numbers": lambda credential, args: {
        "numbers": search_numbers(
            credential,
            country=args["country"],
            number_type=args["number_type"],
            area_code=args.get("area_code"),
            contains=args.get("contains"),
            voice=bool(args.get("voice", True)),
            sms=bool(args.get("sms", False)),
        )
    },
    "number_prices": lambda credential, args: number_prices(credential, country=args["country"]),
    "purchase_number": lambda credential, args: purchase_number(
        credential,
        subaccount_sid=args["subaccount_sid"],
        phone_number=args["phone_number"],
        voice_url=args["voice_url"],
        status_callback=args["status_callback"],
    ),
    "configure_number": lambda credential, args: configure_number(
        credential,
        subaccount_sid=args["subaccount_sid"],
        number_sid=args["number_sid"],
        voice_url=args["voice_url"],
        status_callback=args["status_callback"],
    ),
    "release_number": lambda credential, args: release_number(
        credential, subaccount_sid=args["subaccount_sid"], number_sid=args["number_sid"]
    ),
}
