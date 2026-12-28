"""The clock says that it turned.

Each scheduled task writes one row: when it last started, finished and succeeded, and its counts. A
stopped clock leaves an old time behind, which is what tells it from a quiet day (ADR-080). The database
lets each worker's own role speak only for its own task.

Nothing here may stop the work it describes: a record that cannot be written is dropped.
"""

from __future__ import annotations

from collections.abc import Callable

from app.core.db import INTEGRATION_CREDENTIALS_ACTOR, INTEGRATION_ROLE, machine_token
from app.core.postgrest import caller_rest
from app.core.runner import AUTOMATION_ACTOR
from app.core.runner import ROLE as AUTOMATION_ROLE

AUTOMATION_TICK = "automation-tick"
CUSTOMER_NOTIFICATIONS = "customer-notifications"
INTEGRATION_SYNC = "integration-sync"

_IDENTITY = {
    AUTOMATION_TICK: (AUTOMATION_ROLE, AUTOMATION_ACTOR),
    CUSTOMER_NOTIFICATIONS: ("customer_notification_worker", "00000000-0000-4000-8000-0000000000b1"),
    INTEGRATION_SYNC: (INTEGRATION_ROLE, INTEGRATION_CREDENTIALS_ACTOR),
}


def record(settings, task: str, outcome: str, counts: dict | None = None) -> None:
    role, actor = _IDENTITY[task]
    try:
        caller_rest(
            settings.supabase_url,
            settings.supabase_publishable_key,
            machine_token(settings.supabase_jwt_secret, role=role, sub=actor),
            "POST",
            "rpc/record_scheduled_task",
            json={"p_task": task, "p_outcome": outcome, "p_counts": counts or {}},
            timeout=3.0,
        )
    except Exception:  # noqa: BLE001 - see the module's own note
        return


def recorded(settings, task: str, work: Callable[[], dict]) -> dict:
    """Do the work between a `started` and its outcome. A failure is recorded and raised unchanged."""
    record(settings, task, "started")
    try:
        counts = work()
    except Exception:
        record(settings, task, "failed")
        raise
    record(settings, task, "succeeded", {key: value for key, value in counts.items() if type(value) is int})
    return counts
