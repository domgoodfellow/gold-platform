"""Every request to ElevenLabs, and what its refusals mean.

Always `https://api.elevenlabs.io`, except that a local test run may point `ELEVENLABS_API_BASE`
at a fake provider on this machine. Anything that is not a loopback address is ignored, so a
hosted deployment cannot be redirected by this setting.
"""

from __future__ import annotations

import os
from urllib.parse import quote, urlsplit

import httpx

from app.providers.providers import (
    CredentialRejected,
    MalformedAnswer,
    UpstreamBusy,
    UpstreamRefused,
    UpstreamUnavailable,
)

ELEVENLABS = "https://api.elevenlabs.io"
_LOOPBACK = ("127.0.0.1", "localhost")


def api_base() -> str:
    override = os.environ.get("ELEVENLABS_API_BASE", "").strip().rstrip("/")
    return override if override and urlsplit(override).hostname in _LOOPBACK else ELEVENLABS


def playable(url: object) -> str | None:
    """A sample's address, only when a browser may safely be sent to it."""
    if not isinstance(url, str):
        return None
    parts = urlsplit(url)
    local = api_base() != ELEVENLABS and parts.scheme == "http" and parts.hostname in _LOOPBACK
    return url if parts.hostname and (parts.scheme == "https" or local) else None


def segment(value: str) -> str:
    """One path segment. An id is data, so it can never add a path of its own."""
    return quote(value, safe="")


def _reason(response: httpx.Response, secret: str) -> str:
    """The provider's own code and message, bounded and never carrying the key."""
    try:
        detail = response.json().get("detail")
    except (ValueError, AttributeError):
        detail = None
    if isinstance(detail, dict):
        parts = [detail.get("code") or detail.get("status"), detail.get("message")]
        text = ": ".join(part for part in parts if isinstance(part, str) and part)
    elif isinstance(detail, list) and detail and isinstance(detail[0], dict):
        text = f"{'.'.join(str(part) for part in detail[0].get('loc', []))}: {detail[0].get('msg', '')}"
    else:
        text = ""
    return (text or "no reason given").replace(secret, "[key]")[:300]


def request(
    secret: str,
    method: str,
    path: str,
    *,
    params: dict | list | None = None,
    body: dict | None = None,
    timeout: float = 15.0,
) -> dict | None:
    """One call. `None` is a 404: the provider says there is no such thing."""
    try:
        response = httpx.request(
            method,
            f"{api_base()}{path}",
            headers={"xi-api-key": secret},
            params=params,
            json=body,
            timeout=timeout,
            follow_redirects=False,
        )
    except httpx.HTTPError as failure:
        raise UpstreamUnavailable(f"ElevenLabs could not be reached: {type(failure).__name__}") from None

    status = response.status_code
    if status == 404:
        return None
    if status in (401, 403):
        raise CredentialRejected(f"ElevenLabs refused the key ({status}): {_reason(response, secret)}")
    if status == 429:
        raise UpstreamBusy("ElevenLabs is limiting requests. Try again in a minute.")
    if status >= 500 or status == 408:
        raise UpstreamUnavailable(f"ElevenLabs could not serve the request ({status}).")
    if status >= 300:
        raise UpstreamRefused(f"ElevenLabs refused the request ({status}): {_reason(response, secret)}")
    try:
        answer = response.json()
    except ValueError:
        answer = None
    if not isinstance(answer, dict):
        raise MalformedAnswer("ElevenLabs answered in a form that could not be read.")
    return answer
