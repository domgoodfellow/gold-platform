"""Bounded operational checks for people, authorized agents and delegated schedules; no repair or reveal.

One check, two ways to prove who may run it. A person's own token admits a human check and, under a
published Agent's grants, an Agent's (ADR-060). A platform machine delegation admits a scheduled
check, decided again by the database before every read and write (ADR-061). Everything after
admission -- what is read, compared, concluded and kept -- is this one module.

Every completed result states its conclusion: `no_problems`, `problems_found` (the check finished and
found something to act on) or `not_completed` (it could not finish, for example the carrier was
unreachable). A scheduled run the database refuses is recorded as `refused`.
"""
from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID, uuid4, uuid5
import re
from typing import TypedDict

import httpx

from app.core.config import ProviderOperationsSettings
from app.core.db import delegated_provider_check_context, record_delegated_provider_check, record_provider_check
from app.core.runner import AUTOMATION_ACTOR
from app.errors import DomainError, NotFoundError, ValidationError
from app.providers.providers import reconciliation_name_for
from app.services.providers.reconciliation import compare_with_remote

CHECK_OPERATIONS = frozenset({"inspect", "verify", "reconcile", "resources", "history"})
# What a delegation may name, and the order a sequence runs them in.
SEQUENCE = ("verify", "reconcile")
# Completed findings an operator acts on: drift from the carrier and failed provisioning.
ATTENTION = ("remote_missing", "remote_changed", "failed")
ACCOUNT_COLUMNS = "id,provider_key,label,status,verification_state,credential_set_at,last_verified_at"


class ProviderCheckResult(TypedDict, total=False):
    operation: str
    outcome: str
    conclusion: str
    requestId: str
    scope: dict
    actorId: str
    trigger: str
    checkedAt: str
    account: dict
    findings: list[dict]
    unmanaged: list[dict]
    counts: dict[str, int]
    findingsTotal: int
    unmanagedTotal: int
    recommendations: list[dict]
    ok: bool
    error: str | None
    metadata: dict


def _headers(settings, token: str) -> dict:
    return {"apikey": settings.supabase_publishable_key, "Authorization": f"Bearer {token}"}


def _rpc(settings, token: str, path: str, arguments: dict):
    try:
        response = httpx.post(f"{settings.supabase_url}/rest/v1/rpc/{path}", headers=_headers(settings, token), json=arguments, timeout=15.0)
    except httpx.HTTPError:
        raise DomainError("The operational evidence service is unavailable.") from None
    if response.status_code >= 400:
        if response.status_code in (401, 403, 404):
            raise NotFoundError("Provider check access was denied or the account is unavailable.")
        raise DomainError("The operational evidence could not be read or recorded.")
    return response.json() if response.content else None


def operating_organization(settings, token: str) -> str:
    value = _rpc(settings, token, "caller_operating_organization_id", {})
    if not isinstance(value, str):
        raise NotFoundError("Operating organization membership is required.")
    return str(UUID(value))


def check_actor(settings, *, token: str, organization_id: str, account_id: str | None = None) -> str:
    value = _rpc(settings, token, "provider_check_actor", {"p_organization_id": organization_id, "p_account_id": account_id})
    try:
        return str(UUID(str(value)))
    except (ValueError, TypeError):
        raise NotFoundError("Provider check access was denied.") from None


def operation_history(settings, *, token: str, organization_id: str, account_id: str | None = None, request_id: str | None = None) -> list[dict]:
    rows = _rpc(settings, token, "provider_operation_history", {"p_organization_id": organization_id,
        "p_account_id": account_id, "p_limit": 20, "p_request_id": request_id})
    if not isinstance(rows, list):
        raise DomainError("Operational history is unavailable.")
    return rows


def _read(settings, token: str, table: str, params: dict) -> list[dict]:
    try:
        response = httpx.get(f"{settings.supabase_url}/rest/v1/{table}", headers=_headers(settings, token), params=params, timeout=15.0)
    except httpx.HTTPError:
        raise DomainError("The operational records service is unavailable.") from None
    if response.status_code >= 400:
        raise DomainError("The operational records could not be read.")
    rows = response.json()
    if not isinstance(rows, list):
        raise DomainError("The operational records were not in the expected format.")
    return rows


class CallerAccess:
    """A person's own token. RLS and the platform commands prove authority, for a human or an Agent."""

    triggers = frozenset({"human", "agent"})

    def __init__(self, token: str) -> None:
        self._token = token

    def __repr__(self) -> str:  # never a token in a trace
        return "CallerAccess()"

    def admit(self, settings, organization_id: str, account_id: str | None, operation: str) -> str:
        return check_actor(settings, token=self._token, organization_id=organization_id, account_id=account_id)

    def history(self, settings, *, organization_id: str, account_id: str | None, request_id: str | None = None) -> list[dict]:
        return operation_history(settings, token=self._token, organization_id=organization_id, account_id=account_id, request_id=request_id)

    def accounts(self, settings, account_id: str | None) -> list[dict]:
        return _read(settings, self._token, "platform_provider_accounts", {"select": ACCOUNT_COLUMNS,
            **({"id": f"eq.{account_id}"} if account_id else {}), "order": "label.asc", "limit": 101})

    def reload(self, settings, account_id: str) -> list[dict]:
        return _read(settings, self._token, "platform_provider_accounts", {"select": ACCOUNT_COLUMNS, "id": f"eq.{account_id}"})

    def standings(self, settings, provider_key: str):
        token = self._token
        return _rpc(settings, token, "platform_provider_organization_overview", {"p_provider_key": provider_key, "p_organization_id": None})

    def resources(self, settings, binding_ids: list[str]) -> list[dict]:
        rows = []
        for offset in range(0, len(binding_ids), 100):
            rows.extend(_read(settings, self._token, "organization_provider_resources", {"select": "id,organization_id,resource_type,external_id,status,config",
                "binding_id": f"in.({','.join(binding_ids[offset:offset+100])})", "limit": 200}))
        return rows

    def operate(self, settings, account_id: str, operation: str) -> dict:
        from app.services.providers.operations import OperateCommand, operate
        return operate(settings, token=self._token, command=OperateCommand(account_id, operation, {}))

    def observe(self, settings, *, organization_id: str, provider_key: str, state: str, detail: str | None) -> None:
        token = self._token
        _rpc(settings, token, "record_provider_binding_reconciliation", {"p_organization_id": organization_id,
            "p_provider_key": provider_key, "p_state": state, "p_detail": detail})

    def record(self, settings, *, actor: str, account_id: str, request_id: str, trigger: str, result: dict) -> dict:
        return record_provider_check(settings, actor_id=actor, account_id=account_id, request_id=request_id, trigger=trigger, result=result)


class DelegatedAccess:
    """A platform machine delegation (ADR-061). It holds no token: the provider runtime asks the
    database, which decides the delegation again for each operation and for the evidence it keeps."""

    triggers = frozenset({"schedule"})

    def __init__(self, delegation_id: str) -> None:
        self.delegation_id = str(UUID(delegation_id))
        self._context: dict | None = None
        self._operation = ""
        self._observations: list[dict] = []

    def __repr__(self) -> str:
        return f"DelegatedAccess({self.delegation_id})"

    def admit(self, settings, organization_id: str, account_id: str | None, operation: str) -> str:
        if operation not in SEQUENCE:
            raise ValidationError("That check cannot be delegated.")
        try:
            context = delegated_provider_check_context(settings, delegation_id=self.delegation_id, operation=operation)
        except PermissionError as refusal:
            raise NotFoundError(str(refusal) or "The scheduled check was refused.") from None
        except (RuntimeError, httpx.HTTPError):
            raise DomainError("The scheduled check's authority could not be confirmed.") from None
        delegation = context.get("delegation") or {}
        if delegation.get("organizationId") != organization_id or (context.get("account") or {}).get("id") != account_id:
            raise NotFoundError("The scheduled check was not delegated for that account.")
        self._context, self._operation = context, operation
        self._observations = []
        return AUTOMATION_ACTOR

    def history(self, settings, **_) -> list[dict]:
        # Every run mints its own request identities; a delegation never replays another's evidence.
        return []

    def accounts(self, settings, account_id: str | None) -> list[dict]:
        account = (self._context or {}).get("account")
        return [account] if account and account.get("id") == account_id else []

    def reload(self, settings, account_id: str) -> list[dict]:
        # Read again through the delegation, which is decided again before anything is returned.
        observations = self._observations
        self.admit(settings, (self._context or {}).get("delegation", {}).get("organizationId"), account_id, self._operation)
        self._observations = observations
        return self.accounts(settings, account_id)

    def standings(self, settings, provider_key: str):
        return (self._context or {}).get("standings")

    def resources(self, settings, binding_ids: list[str]) -> list[dict]:
        raise ValidationError("That check cannot be delegated.")

    def operate(self, settings, account_id: str, operation: str) -> dict:
        from app.services.providers.operations import run_operation
        if operation not in {"verify", "list_subaccounts"}:
            raise ValidationError("That operation cannot be delegated.")
        return run_operation(settings, account_id=account_id, operation=operation, arguments={})

    def observe(self, settings, *, organization_id: str, provider_key: str, state: str, detail: str | None) -> None:
        # Applied by the database with the evidence, only to bindings under the delegated account.
        self._observations.append({"organizationId": organization_id, "state": state, "detail": detail})

    def record(self, settings, *, actor: str, account_id: str, request_id: str, trigger: str, result: dict) -> dict:
        return record_delegated_provider_check(settings, delegation_id=self.delegation_id, request_id=request_id,
            result=result, observations=self._observations)

    def record_unfinished(self, settings, *, organization_id: str, account_id: str, operation: str, request_id: str, failure: Exception) -> dict:
        """A delegated operation that stopped before it had a result. The database turns it into a
        recorded refusal when the delegation was the reason."""
        result: ProviderCheckResult = {"operation": operation, "outcome": "failed", "conclusion": "not_completed", "requestId": request_id,
            "scope": {"organizationId": organization_id}, "actorId": AUTOMATION_ACTOR, "trigger": "schedule",
            "checkedAt": datetime.now(timezone.utc).isoformat(), "account": {"id": account_id}, "findings": [], "unmanaged": [],
            "counts": {}, "findingsTotal": 0, "unmanagedTotal": 0, "recommendations": [], "ok": False,
            "error": (str(failure) or "The scheduled check could not complete.")[:500], "metadata": {}}
        self._observations = []
        return self.record(settings, actor=AUTOMATION_ACTOR, account_id=account_id, request_id=request_id, trigger="schedule", result=result)


def _safe_account(row: dict) -> dict:
    return {"id": row["id"], "providerKey": row["provider_key"], "label": row["label"], "status": row["status"],
        "verificationState": row["verification_state"], "credentialStored": bool(row.get("credential_set_at")), "lastVerifiedAt": row.get("last_verified_at")}


def _uuid(value: str | None, label: str) -> str | None:
    if value is None:
        return None
    try:
        return str(UUID(value))
    except (ValueError, TypeError, AttributeError):
        raise ValidationError(f"A valid {label} identifier is required.") from None


def execute_check(settings: ProviderOperationsSettings, *, organization_id: str, operation: str, token: str | None = None,
                  access: CallerAccess | DelegatedAccess | None = None, account_id: str | None = None,
                  trigger: str = "human", request_id: str | None = None) -> dict:
    if access is None:
        if not token:
            raise ValidationError("That diagnostic operation is not supported.")
        access = CallerAccess(token)
    # This allowlist precedes every authorization/read, including any credential access.
    if operation not in CHECK_OPERATIONS or trigger not in access.triggers:
        raise ValidationError("That diagnostic operation is not supported.")
    organization_id = _uuid(organization_id, "operating organization")
    account_id = _uuid(account_id, "account")
    request_id = _uuid(request_id, "check") or str(uuid4())
    if operation not in {"inspect", "history"} and not account_id:
        raise ValidationError("Choose an account for this check.")
    actor = access.admit(settings, organization_id, account_id, operation)
    if operation == "history":
        return {"operation": operation, "history": access.history(settings, organization_id=organization_id, account_id=account_id)}
    accounts = access.accounts(settings, account_id)
    if operation == "inspect" and not account_id:
        return {"operation": operation, "accounts": [_safe_account(row) for row in accounts[:100]], "observedAccounts": min(100, len(accounts)), "inventoryMayBePartial": len(accounts) > 100}
    if not accounts:
        raise NotFoundError("The account is unavailable.")
    account = accounts[0]
    if operation in {"verify", "reconcile"}:
        replay = access.history(settings, organization_id=organization_id, account_id=account_id, request_id=request_id)
        if replay:
            previous = replay[0]
            if previous["actorId"] != actor or previous.get("result", {}).get("operation") != operation:
                raise ValidationError("This check identity has already been used.")
            return previous["result"]
    result: ProviderCheckResult = {"operation": operation, "outcome": "succeeded", "requestId": request_id,
        "scope": {"organizationId": organization_id}, "actorId": actor, "trigger": trigger,
        "checkedAt": datetime.now(timezone.utc).isoformat(), "account": _safe_account(account),
        "findings": [], "unmanaged": [], "counts": {}, "findingsTotal": 0, "unmanagedTotal": 0,
        "recommendations": [], "ok": True, "error": None, "metadata": {}}
    standings = None
    if operation in {"inspect", "resources", "reconcile"}:
        standings = access.standings(settings, account["provider_key"])
        if not isinstance(standings, list):
            raise DomainError("Organization readiness is unavailable.")
        own = [row for row in standings if row.get("provider_account_id") == account_id or not row.get("binding_id")]
        if operation in {"inspect", "resources"}:
            result["organizations"] = [{"id": row["organization_id"], "name": row["organization_name"],
                "bindingStatus": row.get("binding_status"), "reconciliationState": row.get("reconciliation_state"),
                "resourceCount": row.get("resource_count"), "lastReconciledAt": row.get("last_reconciled_at")} for row in own[:100]]
        result["organizationsTotal"] = len(own)
    if operation == "resources":
        resources = access.resources(settings, [row["binding_id"] for row in standings if row.get("provider_account_id") == account_id and row.get("binding_id")])
        result["resources"] = [{"id": row["id"], "organizationId": row["organization_id"], "type": row["resource_type"],
            "externalId": row["external_id"], "status": row["status"],
            "number": number if re.fullmatch(r"\+[1-9]\d{6,14}", str(number := (row.get("config") or {}).get("e164") if isinstance(row.get("config"), dict) else "")) else None} for row in resources[:200]]
        result["resourcesObserved"] = len(result["resources"])
        result["inventoryMayBePartial"] = len(resources) >= 200
        return result
    if operation == "inspect":
        return result
    try:
        if operation == "verify":
            verification = access.operate(settings, account_id, "verify")
            ok = bool(verification["ok"])
            # A carrier that answered and refused is a finding; one that could not be reached is not an answer.
            result.update(ok=ok, outcome="succeeded" if ok else "failed", error=(verification.get("error") or "")[:500] or None,
                conclusion="no_problems" if ok else "not_completed" if verification.get("unavailable") else "problems_found")
            if isinstance(verification.get("metadata", {}).get("signing_secrets_readable"), bool):
                result["metadata"] = {"signing_secrets_readable": verification["metadata"]["signing_secrets_readable"]}
            refreshed = access.reload(settings, account_id)
            if not refreshed:
                raise NotFoundError("The checked account could not be reloaded.")
            result["account"] = _safe_account(refreshed[0])
        else:
            if account["status"] != "active" or account["verification_state"] != "verified":
                raise ValidationError("Verify an active account before reconciling it.")
            expected_name = reconciliation_name_for(account["provider_key"])
            if expected_name is None:
                raise ValidationError("Reconciliation is not supported for this account.")
            remote = access.operate(settings, account_id, "list_subaccounts")["subaccounts"]
            comparison = compare_with_remote(account_id=account_id, standings=standings,
                remote=[{"sid": row["sid"], "friendlyName": row.get("friendly_name"), "status": row.get("status")} for row in remote], expected_name=expected_name)
            own_ids = {row["organization_id"] for row in own}
            findings = [row for row in comparison["findings"] if row["organizationId"] in own_ids]
            for finding in findings:
                if finding["health"] in {"in_sync", "remote_missing", "remote_changed"}:
                    access.observe(settings, organization_id=finding["organizationId"], provider_key=account["provider_key"],
                        state=finding["health"], detail=finding["detail"])
                else:
                    # Do not copy historical free-form provisioning errors into model context.
                    finding["detail"] = None
                result["counts"][finding["health"]] = result["counts"].get(finding["health"], 0) + 1
            prioritized = sorted(findings, key=lambda row: row["health"] not in {"remote_missing", "remote_changed", "failed", "provisioning", "suspended"})
            unmanaged_open = sum(row.get("status") != "closed" for row in comparison["unmanaged"])
            result.update(findings=[{**row, "detail": (row.get("detail") or "")[:300] or None} for row in prioritized[:100]],
                unmanaged=[{**row, "sid": row["sid"][:64], "friendlyName": (row.get("friendlyName") or "")[:256] or None,
                    "status": (row.get("status") or "")[:24] or None} for row in comparison["unmanaged"][:50]], findingsTotal=len(findings), unmanagedTotal=len(comparison["unmanaged"]),
                unmanagedOpenTotal=unmanaged_open)
            result["recommendations"] = [{"kind": "review_organization", "organizationId": row["organizationId"],
                "reason": row["health"], "requiresHumanReview": True} for row in findings if row["health"] in {"failed", "remote_missing", "remote_changed"}][:20]
            attention = sum(result["counts"].get(health, 0) for health in ATTENTION) + unmanaged_open
            result["conclusion"] = "problems_found" if attention else "no_problems"
    except DomainError as failure:
        result.update(ok=False, outcome="failed", conclusion="not_completed", error=str(failure)[:500])
    # Only the trusted provider runtime can append a completed check; never the model or UI.
    try:
        return access.record(settings, actor=actor, account_id=account_id, request_id=request_id, trigger=trigger, result=result)
    except (RuntimeError, httpx.HTTPError):
        raise DomainError("The check completed but its operational evidence could not be recorded.") from None


def run_checks(settings: ProviderOperationsSettings, access: CallerAccess | DelegatedAccess, *, organization_id: str,
               account_id: str, operations: list[str], trigger: str, run_id: str | None = None) -> list[dict]:
    """The check sequence a scheduled run and an operator's Run now share: verification, then
    reconciliation once the account verified cleanly. Each step keeps its own evidence."""
    chosen = [operation for operation in SEQUENCE if operation in set(operations)]
    if not chosen or len(chosen) != len(set(operations)):
        raise ValidationError("Choose verification, reconciliation or both.")
    run = UUID(_uuid(run_id, "check run") or str(uuid4()))
    results = []
    for operation in chosen:
        request_id = str(uuid5(run, operation))
        try:
            result = execute_check(settings, access=access, organization_id=organization_id, operation=operation,
                account_id=account_id, trigger=trigger, request_id=request_id)
        except DomainError as failure:
            if not isinstance(access, DelegatedAccess):
                raise
            result = access.record_unfinished(settings, organization_id=organization_id, account_id=account_id,
                operation=operation, request_id=request_id, failure=failure)
        results.append(result)
        if result.get("conclusion") != "no_problems":
            break
    return results
