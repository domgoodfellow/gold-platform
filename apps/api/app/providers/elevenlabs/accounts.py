"""Checking GildOps' own ElevenLabs key.

Two reads, because a key can be restricted to parts of the API: voices, then agents. Neither starts
a conversation, creates an agent or generates speech. Whether the key may also *change* agents
cannot be proved by reading, so the first voice test is what shows it.
"""

from __future__ import annotations

from app.providers.elevenlabs.base import request
from app.providers.providers import UpstreamRefused

_CHECKS = (
    ("/v2/voices", {"page_size": 1, "include_total_count": "false"}, "voices", "voices"),
    ("/v1/convai/agents", {"page_size": 1}, "agents", "agents"),
)


def verify(credential: dict) -> dict:
    """Does this API key work. Returns `{"ok", "error", "metadata"}` rather than raising."""
    secret = credential.get("secret")
    if not secret:
        return {"ok": False, "error": "This account has no credential stored.", "metadata": {}}
    for path, params, field, label in _CHECKS:
        try:
            answer = request(secret, "GET", path, params=params)
        except UpstreamRefused as failure:
            return {"ok": False, "error": f"Reading {label}: {failure}", "metadata": {}}
        if answer is None or not isinstance(answer.get(field), list):
            return {"ok": False, "error": f"Reading {label}: ElevenLabs did not answer with a list.", "metadata": {}}
    return {"ok": True, "error": None, "metadata": {"voices": True, "agents": True}}


OPERATIONS = {"verify": lambda credential, args: verify(credential)}
