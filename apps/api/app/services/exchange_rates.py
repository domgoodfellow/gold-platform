"""The current published exchange rate of a currency pair, for GildOps' own staff.

**One shared service, one source for now.** A rate is the Bank of Canada's published daily rate
of a currency against the Canadian dollar, recorded in `platform_fx_rates` with its source and
observation date. A pair without the Canadian dollar on one side has no published rate here, and
the answer says so rather than chaining two rates into one nobody published.

**Cached, and only this runtime writes the cache.** The latest recorded rate is answered as is
when it is from today (Toronto time), or when the Bank was asked within the last hour; otherwise
the Bank is asked again and what it publishes is recorded first. If the Bank cannot be reached,
the recorded rate is still answered, with its own date, and the failure is reported beside it --
whoever converts decides whether a rate of that age is still fit to show.

**Who may ask.** A member of GildOps' operating organization, proved with the caller's own token.
The answer is a public rate and its date; it carries nothing else from Finance.
"""

from __future__ import annotations

import re
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx

from app.core.config import ExchangeRateSettings
from app.core.db import read_published_exchange_rate, record_published_exchange_rate
from app.errors import DomainError, NotFoundError, ValidationError
from app.providers.bank_of_canada import rates as bank
from app.providers.providers import UpstreamRefused

_CURRENCY = re.compile(r"^[A-Z]{3}$")
TORONTO = ZoneInfo("America/Toronto")
ASK_AGAIN_AFTER = timedelta(hours=1)


def _caller_is_operating_member(settings: ExchangeRateSettings, *, token: str) -> bool:
    response = httpx.post(
        f"{settings.supabase_url}/rest/v1/rpc/caller_operating_organization_id",
        headers={"apikey": settings.supabase_publishable_key, "Authorization": f"Bearer {token}"},
        json={},
        timeout=10.0,
    )
    if response.status_code >= 400:
        raise ValidationError("That could not be completed.")
    return bool(response.json())


def _due(recorded: dict | None, now: datetime) -> bool:
    if recorded is None:
        return True
    today = now.astimezone(TORONTO).date().isoformat()
    if str(recorded.get("observed_on")) >= today:
        return False
    imported = recorded.get("imported_at")
    try:
        imported_at = datetime.fromisoformat(str(imported).replace("Z", "+00:00"))
    except ValueError:
        return True
    return now - imported_at >= ASK_AGAIN_AFTER


def current_rate(settings: ExchangeRateSettings, *, token: str, base: str, quote: str, now: datetime | None = None) -> dict:
    """`{"rate": {...} | None, "reason": None | "not_published" | "unavailable", "refresh_error": str | None}`.

    `rate` is `{"base", "quote", "rate", "observed_on", "source", "imported_at"}` exactly as recorded:
    the Bank's own orientation (`base` per Canadian dollar), whichever way round the pair was asked.
    """
    base = str(base or "").strip().upper()
    quote = str(quote or "").strip().upper()
    if not _CURRENCY.match(base) or not _CURRENCY.match(quote) or base == quote:
        raise ValidationError("A rate is asked for two different three-letter currencies.")
    if not _caller_is_operating_member(settings, token=token):
        raise NotFoundError("Not found.")
    if "CAD" not in (base, quote):
        return {"rate": None, "reason": "not_published", "refresh_error": None}

    currency = base if quote == "CAD" else quote
    now = now or datetime.now(TORONTO)
    try:
        recorded = read_published_exchange_rate(settings, currency=currency)
    except RuntimeError as failure:
        raise DomainError("Recorded exchange rates could not be read.") from failure
    refresh_error: str | None = None
    if _due(recorded, now):
        try:
            published = bank.latest_rate(currency)
        except UpstreamRefused as failure:
            refresh_error = str(failure)
        else:
            if published is None:
                if recorded is None:
                    return {"rate": None, "reason": "not_published", "refresh_error": None}
            else:
                try:
                    record_published_exchange_rate(
                        settings, currency=currency, rate=published["rate"], observed_on=published["observed_on"]
                    )
                    recorded = read_published_exchange_rate(settings, currency=currency)
                except RuntimeError:
                    # Never answered unrecorded: a rate is shown only once its date and source are kept.
                    refresh_error = "The Bank of Canada's rate could not be recorded."
    if recorded is None:
        return {"rate": None, "reason": "unavailable", "refresh_error": refresh_error}
    return {
        "rate": {
            "base": recorded["base_currency"],
            "quote": recorded["quote_currency"],
            "rate": str(recorded["rate"]),
            "observed_on": str(recorded["observed_on"]),
            "source": recorded["source"],
            "imported_at": str(recorded["imported_at"]),
        },
        "reason": None,
        "refresh_error": refresh_error,
    }
