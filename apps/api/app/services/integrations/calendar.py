"""Calendar write-back (ADR-065): what Google reported, and what GildOps changed.

**The database decides; this file carries.** Whether a Google change is applied, overwritten or
flagged for a person is decided by `reconcile_calendar_inbound` from the calendar's mode and conflict
policy. Which changes are due to be sent, and what a send's outcome means for the link, are
`claim_calendar_pushes` and `complete_calendar_push`. What lives here is the vendor's side: turning
a synchronized page into GildOps' terms, and sending one event with the connection's own token.
"""

from __future__ import annotations

from app.connectors import oauth_app_for, oauth_provider_for
from app.connectors.google import calendar_event
from app.core import db
from app.providers.providers import UpstreamRefused
from app.services.integrations import credentials

CALENDAR_TYPES = ("google_calendar",)


def reconcile(settings, resource_id: str, lease_id: str, records: list[dict]) -> dict:
    """Apply one synchronized page to native events, while the page's lease is still held."""
    events = [calendar_event({**(record.get("metadata") or {}), "id": record["external_id"]}) for record in records]
    for event, record in zip(events, records):
        if record.get("deleted"):
            event["deleted"] = True
    return db._integration_rpc(
        settings, "reconcile_calendar_inbound", {"p_resource_id": resource_id, "p_lease_id": lease_id, "p_events": events}
    ) or {}


def push(settings, event_id: str | None = None, limit: int = 20) -> dict:
    """Send what is due: one event (just saved by a person) or the oldest due across businesses."""
    items = db._integration_rpc(settings, "claim_calendar_pushes", {"p_event_id": event_id, "p_limit": limit}) or []
    tokens: dict[str, str] = {}
    counts: dict[str, int] = {}
    for item in items:
        result = _send(settings, item, tokens)
        counts[result["outcome"]] = counts.get(result["outcome"], 0) + 1
        db._integration_rpc(
            settings,
            "complete_calendar_push",
            {
                "p_event_id": item["event_id"],
                "p_lease_id": item["lease_id"],
                "p_outcome": result["outcome"],
                "p_pushed_hash": item["hash"],
                "p_etag": result.get("etag"),
                "p_remote_updated": result.get("updated"),
                "p_error": result.get("error"),
            },
        )
    return {"claimed": len(items), **counts}


def _send(settings, item: dict, tokens: dict[str, str]) -> dict:
    provider, app = oauth_provider_for(item["connector_key"]), oauth_app_for(item["connector_key"])
    if provider is None or app is None or not hasattr(provider, "calendar_send"):
        return {"outcome": "failed", "error": "This calendar cannot be changed from GildOps."}
    connection_id = item["connection_id"]
    held = None
    try:
        if connection_id not in tokens:
            held = credentials.held(settings, connection_id)
            if not held:
                return {"outcome": "failed", "error": "Reconnect this account."}
            tokens[connection_id], _ = credentials.usable_token(settings, provider, app, connection_id, held)
        return provider.calendar_send(tokens[connection_id], item)
    except UpstreamRefused as failure:
        message = str(failure)[:300]
        for secret in [tokens.get(connection_id), (held or {}).get("refresh_token"), (held or {}).get("access_token")]:
            if secret:
                message = message.replace(secret, "[redacted]")
        return {"outcome": "retry", "error": message}
