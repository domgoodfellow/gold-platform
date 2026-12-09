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

from app.providers.providers import MalformedAnswer, UpstreamRefused, UpstreamUnavailable
from app.providers.twilio import accounts
from app.providers.twilio.accounts import _auth, _delete, _get, _post, account_row

_NUMBER = re.compile(r"^PN[0-9a-fA-F]{32}$")
_E164 = re.compile(r"^\+[1-9][0-9]{7,14}$")
_COUNTRY = re.compile(r"^[A-Z]{2}$")
_STATUSES = {"active", "suspended", "closed"}
# GildOps' number types, and the path segment and pricing name Twilio gives each.
_TYPES = {"local": ("Local", "local"), "mobile": ("Mobile", "mobile"), "toll_free": ("TollFree", "toll free")}
PRICING = "https://pricing.twilio.com/v1"


def _subaccount(credential: dict, sid: object) -> dict:
    """The subaccount `sid`, read with the parent's credential, or a refusal if it is not the parent's."""
    return accounts._owned_subaccount(credential, sid)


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


# Search criteria Twilio applies only to the United States and Canada.
_NANP = {"US", "CA"}
_REGION = re.compile(r"^[A-Z]{2}$")
_LOCALITY = re.compile(r"^[^\W\d_][\w .'\-’]{0,63}$")
_POSTAL = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ]{1,9}$")
_ADDRESS_REQUIREMENTS = {"none", "any", "local", "foreign"}


def _get_unless_absent(credential: dict, path: str, params: dict | None = None) -> dict | None:
    """A read that answers `None` when Twilio has no such resource (404), rather than refusing."""
    try:
        response = accounts.httpx.get(f"{accounts.API}{path}", auth=_auth(credential), params=params, timeout=15.0)
    except accounts.httpx.HTTPError as failure:
        raise UpstreamUnavailable(f"Twilio could not be reached: {type(failure).__name__}") from failure
    if response.status_code == 404:
        return None
    return accounts._parse(response)


def _country(country: object) -> str:
    if not isinstance(country, str) or not _COUNTRY.match(country):
        raise UpstreamRefused("A country is its two-letter code.")
    return country


def number_types(credential: dict, *, country: str) -> dict:
    """Which of GildOps' number types Twilio offers in one country, as Twilio lists them now.

    `offered` is false when Twilio sells no numbers in that country at all. `other_types` names the
    kinds Twilio lists that GildOps does not buy, so nobody mistakes their absence for Twilio's.
    """
    country = _country(country)
    parent = credential["external_account_id"]
    body = _get_unless_absent(credential, f"/Accounts/{parent}/AvailablePhoneNumbers/{country}.json")
    if body is None:
        return {"country": country, "offered": False, "types": [], "other_types": []}
    listed = set((body.get("subresource_uris") or {}).keys())
    return {
        "country": country,
        "offered": True,
        "types": [key for key in _TYPES if key in listed],
        "other_types": sorted(listed - set(_TYPES)),
    }


def _available_row(row: dict) -> dict:
    capabilities = row.get("capabilities") or {}
    requirement = str(row.get("address_requirements") or "none").lower()
    return {
        "phone_number": row.get("phone_number"),
        "friendly_name": row.get("friendly_name"),
        "locality": row.get("locality"),
        "region": row.get("region"),
        "rate_center": row.get("rate_center"),
        "lata": row.get("lata"),
        "postal_code": row.get("postal_code"),
        "iso_country": row.get("iso_country"),
        # Unknown wording is kept as a requirement, never read as "none".
        "address_requirements": requirement if requirement in _ADDRESS_REQUIREMENTS else "any",
        "beta": bool(row.get("beta")),
        "capabilities": {
            "voice": bool(capabilities.get("voice", capabilities.get("Voice"))),
            "sms": bool(capabilities.get("SMS", capabilities.get("sms"))),
            "mms": bool(capabilities.get("MMS", capabilities.get("mms"))),
        },
    }


def search_numbers(
    credential: dict,
    *,
    country: str,
    number_type: str,
    area_code: str | None = None,
    contains: str | None = None,
    region: str | None = None,
    locality: str | None = None,
    postal_code: str | None = None,
    near_number: str | None = None,
    distance: int | None = None,
    voice: bool = True,
    sms: bool = False,
    page_size: int = 30,
) -> dict:
    """Numbers Twilio offers to buy now, matching every criterion given.

    `{"offered": bool, "numbers": [...]}`. `offered` is false when Twilio sells no numbers of that
    type in that country, which is a different answer from none matching. A required capability is
    sent to Twilio and checked again on every number it returns: nothing lacking one is passed on.
    """
    country = _country(country)
    if number_type not in _TYPES:
        raise UpstreamRefused(f"Unsupported number type: {number_type}")
    params: dict[str, str] = {"PageSize": str(max(1, min(int(page_size), 50)))}
    geographic = any(value for value in (area_code, region, postal_code, near_number))
    if geographic and country not in _NANP:
        raise UpstreamRefused("Area code, province, postal code and nearby searches apply only in Canada and the United States.")
    if area_code:
        if not re.fullmatch(r"[0-9]{3}", str(area_code)):
            raise UpstreamRefused("An area code is 3 digits.")
        params["AreaCode"] = str(area_code)
    if contains:
        if not re.fullmatch(r"[0-9*]{2,10}", str(contains)):
            raise UpstreamRefused("A number pattern is 2 to 10 digits.")
        params["Contains"] = str(contains)
    if region:
        if not _REGION.match(str(region)):
            raise UpstreamRefused("A province or state is its two-letter code.")
        params["InRegion"] = str(region)
    if locality:
        name = str(locality).strip()
        if not _LOCALITY.match(name):
            raise UpstreamRefused("A city is a name of up to 64 characters.")
        params["InLocality"] = name
    if postal_code:
        if not _POSTAL.match(str(postal_code).strip()):
            raise UpstreamRefused("That is not a postal code.")
        params["InPostalCode"] = str(postal_code).strip().upper()
    if near_number:
        if not _E164.match(str(near_number)):
            raise UpstreamRefused("A nearby number is written in international form, such as +14165550142.")
        params["NearNumber"] = str(near_number)
        if distance is not None:
            if not 1 <= int(distance) <= 500:
                raise UpstreamRefused("A distance is 1 to 500 miles.")
            params["Distance"] = str(int(distance))
    if voice:
        params["VoiceEnabled"] = "true"
    if sms:
        params["SmsEnabled"] = "true"
    parent = credential["external_account_id"]
    segment = _TYPES[number_type][0]
    body = _get_unless_absent(credential, f"/Accounts/{parent}/AvailablePhoneNumbers/{country}/{segment}.json", params)
    if body is None:
        return {"offered": False, "numbers": []}
    rows = body.get("available_phone_numbers")
    if not isinstance(rows, list):
        raise MalformedAnswer("Twilio's answer held no list of available numbers.")
    found = []
    for raw in rows:
        if not isinstance(raw, dict):
            continue
        row = _available_row(raw)
        if not isinstance(row["phone_number"], str) or not _E164.match(row["phone_number"]):
            continue
        if (voice and not row["capabilities"]["voice"]) or (sms and not row["capabilities"]["sms"]):
            continue
        found.append(row)
    return {"offered": True, "numbers": found}


def number_prices(credential: dict, *, country: str) -> dict:
    """What Twilio charges each month for each number type in one country."""
    if not isinstance(country, str) or not _COUNTRY.match(country):
        raise UpstreamRefused("A country is its two-letter code.")
    try:
        response = httpx.get(f"{PRICING}/PhoneNumbers/Countries/{country}", auth=_auth(credential), timeout=15.0)
    except httpx.HTTPError as failure:
        raise UpstreamUnavailable(f"Twilio could not be reached: {type(failure).__name__}") from failure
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
    "number_types": lambda credential, args: number_types(credential, country=args["country"]),
    "search_numbers": lambda credential, args: search_numbers(
        credential,
        country=args["country"],
        number_type=args["number_type"],
        area_code=args.get("area_code"),
        contains=args.get("contains"),
        region=args.get("region"),
        locality=args.get("locality"),
        postal_code=args.get("postal_code"),
        near_number=args.get("near_number"),
        distance=args.get("distance"),
        voice=bool(args.get("voice", True)),
        sms=bool(args.get("sms", False)),
        page_size=int(args.get("page_size") or 30),
    ),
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
