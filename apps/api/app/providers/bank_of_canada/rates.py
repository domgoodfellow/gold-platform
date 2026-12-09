"""The Bank of Canada's published daily exchange rates (its Valet API).

**The only module in this repository that knows the Bank exists.** No credential and no SDK: one
HTTPS read of a public series and a JSON body.

**The rate is passed on exactly as the Bank wrote it**, as text, so nothing here rounds it through
a float. A series is one currency against the Canadian dollar (`FXUSDCAD` is how many Canadian
dollars one US dollar buys); the Bank publishes no cross rates and this module invents none.
"""

from __future__ import annotations

import re
from datetime import date

import httpx

from app.providers.providers import MalformedAnswer, UpstreamRefused, UpstreamUnavailable

API = "https://www.bankofcanada.ca/valet/observations"
_CURRENCY = re.compile(r"^[A-Z]{3}$")
_RATE = re.compile(r"^[0-9]+(\.[0-9]+)?$")


def series_for(currency: str) -> str:
    return f"FX{currency}CAD"


def latest_rate(currency: str, *, timeout: float = 10.0) -> dict | None:
    """The newest published rate of `currency` in Canadian dollars, or `None` when the Bank
    publishes no series for that currency.

    `{"currency", "series", "rate", "observed_on"}`; `rate` is the Bank's own decimal text.
    """
    if not isinstance(currency, str) or not _CURRENCY.match(currency) or currency == "CAD":
        raise UpstreamRefused("A Bank of Canada rate is one currency against the Canadian dollar.")
    series = series_for(currency)
    try:
        # A few recent observations, because the newest may be published without a value yet.
        response = httpx.get(f"{API}/{series}/json", params={"recent": "5"}, timeout=timeout)
    except httpx.HTTPError as failure:
        raise UpstreamUnavailable(f"The Bank of Canada could not be reached: {type(failure).__name__}") from failure
    if response.status_code == 404:
        return None
    if response.status_code == 429 or response.status_code >= 500:
        raise UpstreamUnavailable(f"The Bank of Canada could not answer now ({response.status_code}).")
    if response.status_code >= 400:
        raise UpstreamRefused(f"The Bank of Canada refused the request ({response.status_code}).")
    try:
        observations = response.json().get("observations")
    except ValueError as failure:
        raise MalformedAnswer("The Bank of Canada's answer was not JSON.") from failure
    if not isinstance(observations, list):
        raise MalformedAnswer("The Bank of Canada's answer held no observations.")

    newest: dict | None = None
    for row in observations:
        if not isinstance(row, dict):
            continue
        value = (row.get(series) or {}).get("v") if isinstance(row.get(series), dict) else None
        day = row.get("d")
        if not isinstance(value, str) or not _RATE.match(value.strip()) or not isinstance(day, str):
            continue
        try:
            observed = date.fromisoformat(day)
        except ValueError:
            continue
        if newest is None or observed > newest["_day"]:
            newest = {"currency": currency, "series": series, "rate": value.strip(), "observed_on": day, "_day": observed}
    if newest is None:
        raise MalformedAnswer(f"The Bank of Canada published no usable {series} observation.")
    newest.pop("_day")
    return newest
