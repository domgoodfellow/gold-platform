"""Contact and price book imports a person queued, applied batch by batch.

Every batch is one database call and one transaction: the database picks the import that has waited
longest, applies up to 100 rows as the person who queued it, and says whether it is finished. Nothing
is kept here between calls, so a run that ends early continues on the next minute.
"""
import json
import os
import secrets
import time
from http.server import BaseHTTPRequestHandler

from app.core import db
from app.core.config import load_integration_settings

# Under the minute between runs. Two runs that do meet work on different imports (`skip locked`).
BUDGET_SECONDS = 50.0


def advance(settings, *, budget_seconds=BUDGET_SECONDS, clock=time.monotonic) -> dict:
    deadline = clock() + budget_seconds
    batches = finished = 0
    while clock() < deadline:
        step = db._integration_rpc(settings, "advance_import_queue", {})
        if step is None:
            break
        batches += 1
        finished += bool(step["done"])
    return {"batches": batches, "finished": finished}


class handler(BaseHTTPRequestHandler):  # noqa: N801
    def do_GET(self):  # noqa: N802
        secret = os.environ.get("CRON_SECRET")
        if not secret or not secrets.compare_digest(self.headers.get("authorization", ""), f"Bearer {secret}"):
            self._reply(401, {"error": "rejected"})
            return
        settings = load_integration_settings()
        if settings is None:
            self._reply(503, {"error": "not configured"})
            return
        try:
            self._reply(200, advance(settings))
        except Exception:
            self._reply(503, {"error": "Import worker unavailable"})

    def _reply(self, status, body):
        payload = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
