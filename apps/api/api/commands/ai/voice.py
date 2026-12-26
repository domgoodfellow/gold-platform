"""An agent's voice: is it set up, which voices are there, and a live test of a saved draft.

One endpoint, dispatched by name like `/providers/operate`. The caller's own token proves who is
asking and the database decides what they may do; the provider's key is read by the machine role and
never appears in an answer. Nothing here publishes an agent or touches a telephone call.

Vercel's Python runtime routes a file under `api/` to a path. One file, one route.
"""

from __future__ import annotations

import json
import sys
from http.server import BaseHTTPRequestHandler
from uuid import UUID

from app.auth import AuthError, require_caller
from app.core.config import load_provider_operations_settings
from app.errors import DomainError
from app.services.agents import voice_tests


def _identifier(body: dict, key: str) -> str:
    return str(UUID(str(body.get(key) or "")))


def _run(settings, token: str, operation: str, body: dict) -> dict:
    who = {"token": token, "organization_id": _identifier(body, "organization_id")}
    if operation == "readiness":
        return voice_tests.readiness(settings, **who)
    if operation == "voices":
        filters = body.get("filters")
        return voice_tests.voices(settings, **who, filters=filters if isinstance(filters, dict) else {})
    if operation == "voice":
        voice_id = body.get("voice_id")
        if not isinstance(voice_id, str) or not 1 <= len(voice_id) <= 100:
            raise ValueError("voice_id")
        return voice_tests.voice(settings, **who, voice_id=voice_id)
    if operation == "configuration":
        return voice_tests.configuration(settings, **who, agent_id=_identifier(body, "agent_id"))
    if operation == "start_test":
        draft = body.get("draft")
        if type(draft) is not int:
            raise ValueError("draft")
        return voice_tests.start_test(settings, **who, agent_id=_identifier(body, "agent_id"), draft=draft, test_id=_identifier(body, "test_id"))
    if operation == "end_test":
        return voice_tests.end_test(settings, **who, test_id=_identifier(body, "test_id"))
    raise ValueError("operation")


class handler(BaseHTTPRequestHandler):  # noqa: N801 - Vercel requires this name
    def do_POST(self) -> None:  # noqa: N802 - the base class defines the interface
        settings = load_provider_operations_settings()
        if settings is None:
            self._reply(404, {"error": "Voice is not set up on this deployment.", "code": "deployment"})
            return
        try:
            caller = require_caller(
                self.headers,
                supabase_url=settings.supabase_url,
                supabase_publishable_key=settings.supabase_publishable_key,
            )
        except AuthError as failure:
            self._reply(failure.status, {"error": failure.message})
            return

        length = int(self.headers.get("content-length") or 0)
        try:
            body = json.loads(self.rfile.read(length) or b"{}") if 0 <= length <= 16384 else None
            if not isinstance(body, dict):
                raise ValueError("body")
            answer = _run(settings, caller.token, str(body.get("operation") or ""), body)
        except DomainError as failure:
            self._reply(failure.status, {"error": str(failure), "code": failure.code})
            return
        except ValueError:
            self._reply(400, {"error": "rejected", "code": "validation"})
            return
        except Exception as failure:  # noqa: BLE001 - its kind goes to the log; its words might carry a value
            print(f"voice command failed: {type(failure).__name__}", file=sys.stderr)
            self._reply(500, {"error": "That could not be completed.", "code": "internal"})
            return
        self._reply(200, answer)

    def _reply(self, status: int, body: dict) -> None:
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("cache-control", "no-store")
        self.send_header("content-length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
