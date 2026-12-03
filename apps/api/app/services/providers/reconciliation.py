"""The existing observational comparison, shared by human and agent checks. No repair commands."""
from __future__ import annotations

from collections.abc import Callable


def local_health(row: dict) -> str:
    if not row.get("binding_id") or not row.get("binding_status"):
        return "not_provisioned"
    if row["binding_status"] in ("failed", "provisioning", "suspended"):
        return row["binding_status"]
    return row.get("reconciliation_state") or "unchecked"


def compare_with_remote(*, account_id: str, standings: list[dict], remote: list[dict], expected_name: Callable[[str], str]) -> dict:
    remote_by_sid = {row["sid"]: row for row in remote}
    known = {row["external_account_id"] for row in standings if row.get("external_account_id")}
    findings = []
    for row in standings:
        finding = {"organizationId": row["organization_id"], "health": local_health(row), "detail": row.get("last_error")}
        if row.get("binding_status") != "active" or row.get("provider_account_id") != account_id:
            if row.get("binding_status") == "active":
                finding["health"] = "unchecked"
        elif not row.get("external_account_id"):
            finding.update(health="remote_missing", detail="The binding is active but records no subaccount.")
        else:
            current = remote_by_sid.get(row["external_account_id"])
            if current is None:
                finding.update(health="remote_missing", detail=f"{row['external_account_id']} is not among this account's subaccounts.")
            elif current.get("status") != "active":
                finding.update(health="remote_changed", detail=f"The vendor reports it as {current.get('status') or 'unknown'}.")
            elif current.get("friendlyName") != expected_name(row["organization_id"]):
                finding.update(health="remote_changed", detail=f"Its name at the vendor is now {current.get('friendlyName') or 'empty'}.")
            else:
                finding.update(health="in_sync", detail=None)
        findings.append(finding)
    strays = [row for row in remote if row["sid"] not in known]
    open_strays = [row for row in strays if row.get("status") != "closed"]
    unmanaged = []
    for row in strays:
        owner = next((org for org in standings if not org.get("external_account_id") and expected_name(org["organization_id"]) == row.get("friendlyName")), None)
        alone = sum(other.get("friendlyName") == row.get("friendlyName") for other in open_strays) == 1
        unmanaged.append({**row, "belongsTo": {"organizationId": owner["organization_id"], "organizationName": owner["organization_name"]}
                          if owner and alone and row.get("status") != "closed" else None})
    return {"findings": findings, "unmanaged": unmanaged}
