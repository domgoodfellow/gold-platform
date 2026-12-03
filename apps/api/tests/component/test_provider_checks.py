"""Shared diagnostic workflow and agent boundary. PostgreSQL grants have a separate real-DB suite."""
from copy import deepcopy
from uuid import uuid4

import httpx
import pytest

from app.ai import ToolCall
from app.ai import platform_operations as agent
from app.ai.tools import PLATFORM_TOOLS
from app.core.config import ProviderOperationsSettings
from app.errors import DomainError, NotFoundError, ValidationError
from app.providers.twilio.accounts import subaccount_name
from app.services.providers import checks, operations
from app.services.providers.reconciliation import compare_with_remote

SETTINGS = ProviderOperationsSettings(supabase_url="http://db.test", supabase_publishable_key="public", supabase_jwt_secret="machine")
ORG, ACTOR, ACCOUNT, TARGET = [str(uuid4()) for _ in range(4)]
SECRET = "synthetic-parent-value"
ROW = {"id": ACCOUNT, "provider_key": "twilio", "label": "Parent", "status": "active", "verification_state": "verified",
       "credential_set_at": "now", "last_verified_at": "now", "secret_id": "never-return", "metadata": {"secret": SECRET}}


def standing(identifier=TARGET, **overrides):
    return {"organization_id": identifier, "organization_name": identifier, "binding_id": "binding", "binding_status": "active",
            "provider_account_id": ACCOUNT, "external_account_id": "ACknown", "last_error": None, **overrides}


@pytest.fixture
def world(monkeypatch):
    state = {"row": deepcopy(ROW), "standings": [standing()], "remote": [], "history": [], "recorded": [], "observations": [], "carrier": []}
    monkeypatch.setattr(checks, "check_actor", lambda *a, **kw: ACTOR)
    monkeypatch.setattr(checks, "operation_history", lambda *a, **kw: state["history"])
    monkeypatch.setattr(checks, "_read", lambda *a, **kw: [state["row"]])

    def rpc(settings, token, name, arguments):
        if name == "platform_provider_organization_overview":
            return state["standings"]
        if name == "record_provider_binding_reconciliation":
            state["observations"].append(arguments)
            return None
        pytest.fail(f"Unexpected database command: {name}")

    def upstream(settings, *, token, command):
        state["carrier"].append(command.operation)
        if command.operation == "verify":
            return {"ok": True, "metadata": {"secret": SECRET, "signing_secrets_readable": False}}
        assert command.operation == "list_subaccounts"
        return {"subaccounts": state["remote"]}

    def record(settings, **arguments):
        state["recorded"].append(arguments)
        return arguments["result"]

    monkeypatch.setattr(checks, "_rpc", rpc)
    monkeypatch.setattr(operations, "operate", upstream)
    monkeypatch.setattr(checks, "record_provider_check", record)
    return state


def run(operation, **kwargs):
    return checks.execute_check(SETTINGS, token="human-token", organization_id=ORG, account_id=ACCOUNT, operation=operation, **kwargs)


def test_human_and_agent_receive_equivalent_deterministic_results(world):
    human = run("verify")
    tool = next(t for t in PLATFORM_TOOLS if t.application_operation == "verify")
    broker = agent.PlatformOperations(SETTINGS, "human-token", ORG, (tool,))
    result, trace = broker.run(tool, ToolCall(tool.name, {"account_id": ACCOUNT}, "call-1"))
    automated = result.rows[0]
    for key in ("account", "ok", "metadata", "outcome", "findings", "counts", "scope", "actorId"):
        assert human[key] == automated[key]
    assert human["trigger"] == "human" and automated["trigger"] == "agent"
    assert trace.arguments["request_id"] == automated["requestId"]
    assert automated["metadata"] == {"signing_secrets_readable": False}
    assert SECRET not in repr(result) and SECRET not in repr(trace)
    assert "human-token" not in repr(broker) and "machine" not in repr(broker)


@pytest.mark.parametrize("operation", ["reveal_credential", "purchase_number", "repair", "delete"])
def test_checks_cannot_dispatch_reveal_or_mutations(world, operation):
    with pytest.raises(ValidationError):
        run(operation)
    assert world["carrier"] == world["recorded"] == []


def test_authority_is_checked_before_reading_records_or_carrier(world, monkeypatch):
    def denied(*args, **kwargs):
        raise NotFoundError("Access denied")
    monkeypatch.setattr(checks, "check_actor", denied)
    monkeypatch.setattr(checks, "_read", lambda *a, **k: pytest.fail("read after refusal"))
    with pytest.raises(NotFoundError):
        run("verify")
    assert not world["carrier"]


def test_reconciliation_requires_an_active_verified_parent(world):
    for column, value in (("status", "disabled"), ("verification_state", "failed")):
        world["row"] = {**ROW, column: value}
        result = run("reconcile")
        assert result["outcome"] == "failed"
        assert "Verify an active account" in result["error"]
    assert not world["carrier"]


def test_stale_account_never_falls_back_to_a_different_parent(world, monkeypatch):
    monkeypatch.setattr(checks, "_read", lambda *a, **kw: [])
    with pytest.raises(NotFoundError):
        run("verify")
    assert not world["carrier"]


def test_failed_verification_is_retained_and_does_not_return_arbitrary_metadata(world, monkeypatch):
    monkeypatch.setattr(operations, "operate", lambda *a, **k: {"ok": False, "error": "Provider refused the request (401).", "metadata": {"raw": SECRET}})
    result = run("verify")
    assert result["outcome"] == "failed" and not result["ok"]
    assert result["metadata"] == {}
    assert world["recorded"][0]["result"] == result


def test_provider_failure_is_retained_as_failure_not_empty_success(world, monkeypatch):
    def failed(*args, **kwargs):
        raise operations.ProviderRefusedError("Provider refused the request (503).")
    monkeypatch.setattr(operations, "operate", failed)
    result = run("reconcile")
    assert result["outcome"] == "failed" and "503" in result["error"]
    assert result["counts"] == {} and result["findingsTotal"] == 0
    assert not world["observations"]


def test_reconciliation_records_observations_only_and_filters_other_parents(world):
    other = str(uuid4())
    world["standings"] += [standing(other, provider_account_id="other-parent"), standing(str(uuid4()), binding_id=None, binding_status=None)]
    result = run("reconcile")
    assert result["counts"] == {"remote_missing": 1, "not_provisioned": 1}
    assert other not in repr(result)
    assert world["carrier"] == ["list_subaccounts"]
    assert [row["p_state"] for row in world["observations"]] == ["remote_missing"]
    assert result["recommendations"][0]["requiresHumanReview"] is True


def test_bounded_preview_preserves_exact_finding_counts(world):
    world["standings"] = [standing(str(uuid4())) for _ in range(125)]
    result = run("reconcile")
    assert result["findingsTotal"] == result["counts"]["remote_missing"] == 125
    assert len(result["findings"]) == 100 and len(result["recommendations"]) == 20


def test_request_replay_returns_retained_evidence_without_another_check(world):
    request = str(uuid4())
    first = run("verify", request_id=request)
    world["history"] = [{"actorId": ACTOR, "result": first}]
    assert run("verify", request_id=request) == first
    assert world["carrier"] == ["verify"]
    assert len(world["recorded"]) == 1
    with pytest.raises(ValidationError):
        run("reconcile", request_id=request)


def test_recording_failure_does_not_claim_durable_success(world, monkeypatch):
    monkeypatch.setattr(checks, "record_provider_check", lambda *a, **k: (_ for _ in ()).throw(RuntimeError(SECRET)))
    with pytest.raises(DomainError, match="evidence could not be recorded") as failure:
        run("verify")
    assert SECRET not in str(failure.value)


def test_resource_inspection_excludes_configuration_and_secret_references(world, monkeypatch):
    def read(settings, token, table, params):
        if table == "platform_provider_accounts":
            return [ROW]
        return [{"id": "resource", "organization_id": TARGET, "resource_type": "number", "external_id": "PNtest", "status": "active",
                 "secret_id": "vault-ref", "config": {"e164": "+15555550101", "auth_token": SECRET, "callback": "private-url"}}]
    monkeypatch.setattr(checks, "_read", read)
    result = run("resources")
    assert result["resources"][0]["number"] == "+15555550101"
    assert SECRET not in repr(result) and "vault-ref" not in repr(result) and "private-url" not in repr(result)
    assert not world["recorded"] and not world["carrier"]


def test_published_agent_grants_and_current_actor_authority_are_both_required(monkeypatch):
    admitted = []
    monkeypatch.setattr(agent, "check_actor", lambda *a, **k: admitted.append(k))
    assert agent.platform_operations_for(SETTINGS, token="t", organization_id=ORG, configuration={"configuration": {"tools": []}}) is None
    tool = PLATFORM_TOOLS[0]
    runner = agent.platform_operations_for(SETTINGS, token="t", organization_id=ORG, configuration={"configuration": {"tools": [tool.name]}})
    assert runner.tools == (tool,) and len(admitted) == 1
    def revoked(*a, **k):
        raise NotFoundError("Authority revoked")
    monkeypatch.setattr(agent, "execute_check", revoked)
    result, _ = runner.run(tool, ToolCall(tool.name, {"account_id": ACCOUNT}, "revoked"))
    assert "revoked" in result.error
    other = PLATFORM_TOOLS[1]
    result, _ = runner.run(other, ToolCall(other.name, {"account_id": ACCOUNT}, "ungranted"))
    assert "not offered" in result.error
    result, record = runner.run(tool, ToolCall(tool.name, {"account_id": SECRET}, "bad-input"))
    assert result.error and SECRET not in repr(record)


def test_transport_errors_do_not_echo_body_or_token(monkeypatch):
    def fail(*a, **k):
        raise httpx.ConnectError(SECRET)
    monkeypatch.setattr(httpx, "post", fail)
    with pytest.raises(DomainError) as failure:
        checks.check_actor(SETTINGS, token=SECRET, organization_id=ORG)
    assert SECRET not in str(failure.value)


def test_comparison_preserves_original_lifecycle_drift_and_bootstrap_cases():
    rows = [standing("synced"), standing("renamed", external_account_id="ACr"), standing("gone", external_account_id="ACg"),
            standing("closed", external_account_id="ACc"), standing("none", binding_id=None, binding_status=None, external_account_id=None),
            standing("failed", binding_status="failed", last_error="boom"), standing("bootstrap", provider_account_id=None, external_account_id="ACb")]
    result = compare_with_remote(account_id=ACCOUNT, standings=rows, expected_name=subaccount_name, remote=[
        {"sid": "ACknown", "friendlyName": subaccount_name("synced"), "status": "active"},
        {"sid": "ACr", "friendlyName": "renamed", "status": "active"}, {"sid": "ACc", "status": "closed"},
        {"sid": "ACb", "status": "active"}, {"sid": "ACu", "status": "active"}])
    assert [row["health"] for row in result["findings"]] == ["in_sync", "remote_changed", "remote_missing", "remote_changed", "not_provisioned", "failed", "unchecked"]
    assert [row["sid"] for row in result["unmanaged"]] == ["ACu"]


def test_comparison_attributes_unique_orphans_never_duplicates_or_closed_history():
    rows = [standing(id, binding_status="failed", external_account_id=None) for id in ("one", "two", "three")]
    remote = [{"sid": sid, "friendlyName": subaccount_name(org), "status": status} for sid, org, status in [
        ("lone", "one", "active"), ("twinA", "two", "active"), ("twinB", "two", "active"), ("closed", "three", "closed"), ("unknown", "stranger", "active")]]
    unmanaged = compare_with_remote(account_id=ACCOUNT, standings=rows, remote=remote, expected_name=subaccount_name)["unmanaged"]
    assert [row["belongsTo"]["organizationId"] if row["belongsTo"] else None for row in unmanaged] == ["one", None, None, None, None]
    assert subaccount_name(TARGET) == f"gold-org-{TARGET}"
