"""Bounded operational checks for humans and authorized agents; no infrastructure repair or reveal."""
from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID, uuid4
import re
from typing import TypedDict

import httpx

from app.core.config import ProviderOperationsSettings
from app.core.db import record_provider_check
from app.errors import DomainError, NotFoundError, ValidationError
from app.providers.providers import reconciliation_name_for
from app.services.providers.reconciliation import compare_with_remote

CHECK_OPERATIONS = frozenset({"inspect", "verify", "reconcile", "resources", "history"})
ACCOUNT_COLUMNS = "id,provider_key,label,status,verification_state,credential_set_at,last_verified_at"


class ProviderCheckResult(TypedDict, total=False):
    operation: str
    outcome: str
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


def execute_check(settings: ProviderOperationsSettings, *, token: str, organization_id: str,
                  operation: str, account_id: str | None = None, trigger: str = "human", request_id: str | None = None) -> dict:
    # This allowlist precedes every authorization/read, including any credential access.
    if operation not in CHECK_OPERATIONS or trigger not in {"human", "agent"}:
        raise ValidationError("That diagnostic operation is not supported.")
    organization_id = _uuid(organization_id, "operating organization")
    account_id = _uuid(account_id, "account")
    request_id = _uuid(request_id, "check") or str(uuid4())
    if operation not in {"inspect", "history"} and not account_id:
        raise ValidationError("Choose an account for this check.")
    actor = check_actor(settings, token=token, organization_id=organization_id, account_id=account_id)
    if operation == "history":
        return {"operation": operation, "history": operation_history(settings, token=token, organization_id=organization_id, account_id=account_id)}
    accounts = _read(settings, token, "platform_provider_accounts", {"select": ACCOUNT_COLUMNS, **({"id": f"eq.{account_id}"} if account_id else {}), "order": "label.asc", "limit": 101})
    if operation == "inspect" and not account_id:
        return {"operation": operation, "accounts": [_safe_account(row) for row in accounts[:100]], "observedAccounts": min(100, len(accounts)), "inventoryMayBePartial": len(accounts) > 100}
    if not accounts:
        raise NotFoundError("The account is unavailable.")
    account = accounts[0]
    if operation in {"verify", "reconcile"}:
        replay = operation_history(settings, token=token, organization_id=organization_id, account_id=account_id, request_id=request_id)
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
        standings = _rpc(settings, token, "platform_provider_organization_overview", {"p_provider_key": account["provider_key"], "p_organization_id": None})
        if not isinstance(standings, list):
            raise DomainError("Organization readiness is unavailable.")
        own = [row for row in standings if row.get("provider_account_id") == account_id or not row.get("binding_id")]
        if operation in {"inspect", "resources"}:
            result["organizations"] = [{"id": row["organization_id"], "name": row["organization_name"],
                "bindingStatus": row.get("binding_status"), "reconciliationState": row.get("reconciliation_state"),
                "resourceCount": row.get("resource_count"), "lastReconciledAt": row.get("last_reconciled_at")} for row in own[:100]]
        result["organizationsTotal"] = len(own)
    if operation == "resources":
        ids = [row["binding_id"] for row in standings if row.get("provider_account_id") == account_id and row.get("binding_id")]
        resources = []
        for offset in range(0, len(ids), 100):
            resources.extend(_read(settings, token, "organization_provider_resources", {"select": "id,organization_id,resource_type,external_id,status,config",
                "binding_id": f"in.({','.join(ids[offset:offset+100])})", "limit": 200}))
        result["resources"] = [{"id": row["id"], "organizationId": row["organization_id"], "type": row["resource_type"],
            "externalId": row["external_id"], "status": row["status"],
            "number": number if re.fullmatch(r"\+[1-9]\d{6,14}", str(number := (row.get("config") or {}).get("e164") if isinstance(row.get("config"), dict) else "")) else None} for row in resources[:200]]
        result["resourcesObserved"] = len(result["resources"])
        result["inventoryMayBePartial"] = len(resources) >= 200
        return result
    if operation == "inspect":
        return result
    from app.services.providers.operations import OperateCommand, operate
    try:
        if operation == "verify":
            verification = operate(settings, token=token, command=OperateCommand(account_id, "verify", {}))
            result.update(ok=bool(verification["ok"]), outcome="succeeded" if verification["ok"] else "failed", error=(verification.get("error") or "")[:500] or None)
            if isinstance(verification.get("metadata", {}).get("signing_secrets_readable"), bool):
                result["metadata"] = {"signing_secrets_readable": verification["metadata"]["signing_secrets_readable"]}
            refreshed = _read(settings, token, "platform_provider_accounts", {"select": ACCOUNT_COLUMNS, "id": f"eq.{account_id}"})
            if not refreshed:
                raise NotFoundError("The checked account could not be reloaded.")
            result["account"] = _safe_account(refreshed[0])
        else:
            if account["status"] != "active" or account["verification_state"] != "verified":
                raise ValidationError("Verify an active account before reconciling it.")
            expected_name = reconciliation_name_for(account["provider_key"])
            if expected_name is None:
                raise ValidationError("Reconciliation is not supported for this account.")
            remote = operate(settings, token=token, command=OperateCommand(account_id, "list_subaccounts", {}))["subaccounts"]
            comparison = compare_with_remote(account_id=account_id, standings=standings,
                remote=[{"sid": row["sid"], "friendlyName": row.get("friendly_name"), "status": row.get("status")} for row in remote], expected_name=expected_name)
            own_ids = {row["organization_id"] for row in own}
            findings = [row for row in comparison["findings"] if row["organizationId"] in own_ids]
            for finding in findings:
                if finding["health"] in {"in_sync", "remote_missing", "remote_changed"}:
                    _rpc(settings, token, "record_provider_binding_reconciliation", {"p_organization_id": finding["organizationId"],
                        "p_provider_key": account["provider_key"], "p_state": finding["health"], "p_detail": finding["detail"]})
                else:
                    # Do not copy historical free-form provisioning errors into model context.
                    finding["detail"] = None
                result["counts"][finding["health"]] = result["counts"].get(finding["health"], 0) + 1
            prioritized = sorted(findings, key=lambda row: row["health"] not in {"remote_missing", "remote_changed", "failed", "provisioning", "suspended"})
            result.update(findings=[{**row, "detail": (row.get("detail") or "")[:300] or None} for row in prioritized[:100]],
                unmanaged=[{**row, "sid": row["sid"][:64], "friendlyName": (row.get("friendlyName") or "")[:256] or None,
                    "status": (row.get("status") or "")[:24] or None} for row in comparison["unmanaged"][:50]], findingsTotal=len(findings), unmanagedTotal=len(comparison["unmanaged"]),
                unmanagedOpenTotal=sum(row.get("status") != "closed" for row in comparison["unmanaged"]))
            result["recommendations"] = [{"kind": "review_organization", "organizationId": row["organizationId"],
                "reason": row["health"], "requiresHumanReview": True} for row in findings if row["health"] in {"failed", "remote_missing", "remote_changed"}][:20]
    except DomainError as failure:
        result.update(ok=False, outcome="failed", error=str(failure)[:500])
    # Only the trusted provider runtime can append a completed check; never the model or UI.
    try:
        return record_provider_check(settings, actor_id=actor, account_id=account_id, request_id=request_id, trigger=trigger, result=result)
    except (RuntimeError, httpx.HTTPError):
        raise DomainError("The check completed but its operational evidence could not be recorded.") from None
