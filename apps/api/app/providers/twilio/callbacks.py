"""Reading a carrier callback the way the carrier signed it.

Shared by every handler under `api/webhooks/twilio/`, and by the voice command that tells the
carrier where to call back.
"""

from __future__ import annotations

from urllib.parse import parse_qs


def form_params(body: str) -> dict[str, str]:
    """The carrier posts form-encoded, and signs the parameters rather than the body.

    Last value wins for a repeated key, which is what their signature scheme assumes.
    """
    return {key: values[-1] for key, values in parse_qs(body, keep_blank_values=True).items()}


def public_url(headers, path: str) -> str:
    """The URL the carrier says it called, rebuilt.

    **Taken from the proxy's own headers rather than from configuration**, because the signature
    is over the address they used and a deployment behind a load balancer does not see it any
    other way. A mismatch here fails the signature check, which is the correct outcome: if this
    cannot reconstruct what was signed, it cannot verify anything.
    """
    host = headers.get("x-forwarded-host") or headers.get("host") or ""
    scheme = headers.get("x-forwarded-proto") or "https"
    return f"{scheme}://{host}{path}"
