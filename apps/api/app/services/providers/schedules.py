"""Scheduled provider checks: what the automation clock runs under a platform machine delegation.

**The clock decides nothing.** The database says which delegations are due, claims each by moving it
past this run, and refuses (and records) one whose delegation or delegator no longer holds authority
(ADR-061). What is left runs the same check sequence an operator's Run now runs, through the same
application operation, with the delegation decided again before every read and every write.

**No model runs here.** A result that needs attention is recorded and shown; investigating it with
an Agent is a person's choice, under that person's own session.
"""
from __future__ import annotations

from app.core.config import ProviderOperationsSettings
from app.core.db import claim_due_provider_checks
from app.services.providers.checks import DelegatedAccess, run_checks

CONCLUSIONS = ("no_problems", "problems_found", "not_completed", "refused")


def run_due_checks(settings: ProviderOperationsSettings, *, limit: int = 5) -> dict[str, int]:
    """Run what is due and say how it came out, as counts only: this answer goes into a host log."""
    counts = {"claimed": 0, **{conclusion: 0 for conclusion in CONCLUSIONS}}
    for claim in claim_due_provider_checks(settings, limit=limit):
        counts["claimed"] += 1
        if claim.get("refusal"):
            # Refused and recorded by the database when it was claimed; nothing runs.
            counts["refused"] += 1
            continue
        try:
            results = run_checks(settings, DelegatedAccess(str(claim["delegationId"])),
                organization_id=str(claim["organizationId"]), account_id=str(claim["accountId"]),
                operations=[str(operation) for operation in claim.get("operations") or []],
                trigger="schedule", run_id=str(claim["runId"]))
        except Exception:  # noqa: BLE001 - one delegation's failure must not stop the others
            counts["not_completed"] += 1
            continue
        for result in results:
            conclusion = result.get("conclusion")
            counts[conclusion if conclusion in CONCLUSIONS else "not_completed"] += 1
    return counts
