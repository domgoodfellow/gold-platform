"""Scheduled provider checks under a platform machine delegation (ADR-061), with simulated carrier
answers. Delegation authority itself is decided by PostgreSQL and tested against it separately
(`provider-machine-delegation.test.ts`); here: that the schedule runs the same application operation
as a person, never reaches the carrier when refused, and keeps outcomes apart."""
from copy import deepcopy
from uuid import uuid4

import httpx
import pytest

import api.tasks.automation as tick
from app.core.config import ProviderOperationsSettings
from app.core.runner import AUTOMATION_ACTOR
from app.errors import ValidationError
from app.providers.providers import UpstreamRefused, UpstreamUnavailable
from app.providers.twilio import accounts as twilio
from app.providers.twilio.accounts import subaccount_name
from app.services.providers import checks, operations, schedules

SETTINGS = ProviderOperationsSettings(supabase_url="http://db.test", supabase_publishable_key="public", supabase_jwt_secret="machine")
ORG, OPERATOR, ACCOUNT, TARGET, DELEGATION = [str(uuid4()) for _ in range(5)]
ROW = {"id": ACCOUNT, "provider_key": "twilio", "label": "Parent", "status": "active", "verification_state": "verified",
       "credential_set_at": "now", "last_verified_at": "now"}
STANDING = {"organization_id": TARGET, "organization_name": "Target", "binding_id": "binding", "binding_status": "active",
            "provider_account_id": ACCOUNT, "external_account_id": "ACknown", "last_error": None}


@pytest.fixture
def world(monkeypatch):
    state = {"refusal": None, "carrier": [], "recorded": [], "observed": [], "verify": {"ok": True, "metadata": {"signing_secrets_readable": True}},
             "remote": [{"sid": "ACknown", "friendly_name": subaccount_name(TARGET), "status": "active"}], "claims": []}

    def context(settings, *, delegation_id, operation):
        assert delegation_id == DELEGATION
        if state["refusal"]:
            raise PermissionError(state["refusal"])
        return {"delegation": {"id": DELEGATION, "organizationId": ORG, "operations": ["verify", "reconcile"]},
                "account": deepcopy(ROW), "standings": [deepcopy(STANDING)] if operation == "reconcile" else []}

    def record_delegated(settings, *, delegation_id, request_id, result, observations):
        if state["refusal"]:
            result = {**result, "outcome": "failed", "conclusion": "refused", "error": state["refusal"]}
        state["recorded"].append({"trigger": "schedule", "request_id": request_id, "result": result, "observations": observations})
        return result

    def run_operation(settings, *, account_id, operation, arguments):
        state["carrier"].append(operation)
        if operation == "verify":
            return deepcopy(state["verify"])
        return {"subaccounts": deepcopy(state["remote"])}

    # The human path, simulated at the same seams as test_provider_checks.py.
    monkeypatch.setattr(checks, "check_actor", lambda *a, **k: OPERATOR)
    monkeypatch.setattr(checks, "operation_history", lambda *a, **k: [])
    monkeypatch.setattr(checks, "_read", lambda *a, **k: [deepcopy(ROW)])

    def rpc(settings, token, name, arguments):
        if name == "platform_provider_organization_overview":
            return [deepcopy(STANDING)]
        if name == "record_provider_binding_reconciliation":
            state["observed"].append(arguments)
            return None
        pytest.fail(f"Unexpected database command: {name}")

    def human_operate(settings, *, token, command):
        return run_operation(settings, account_id=command.account_id, operation=command.operation, arguments={})

    def record_human(settings, **arguments):
        state["recorded"].append(arguments)
        return arguments["result"]

    monkeypatch.setattr(checks, "_rpc", rpc)
    monkeypatch.setattr(operations, "operate", human_operate)
    monkeypatch.setattr(checks, "record_provider_check", record_human)
    monkeypatch.setattr(checks, "delegated_provider_check_context", context)
    monkeypatch.setattr(checks, "record_delegated_provider_check", record_delegated)
    monkeypatch.setattr(operations, "run_operation", run_operation)
    monkeypatch.setattr(schedules, "claim_due_provider_checks", lambda settings, limit: deepcopy(state["claims"]))
    return state


def claim(operations_=("verify", "reconcile")):
    return {"delegationId": DELEGATION, "runId": str(uuid4()), "organizationId": ORG, "accountId": ACCOUNT, "operations": list(operations_)}


def test_schedule_and_run_now_share_one_operation_and_differ_only_in_who_proved_authority(world):
    run = str(uuid4())
    manual = checks.run_checks(SETTINGS, checks.CallerAccess("human-token"), organization_id=ORG, account_id=ACCOUNT,
        operations=["verify", "reconcile"], trigger="human", run_id=run)
    scheduled = checks.run_checks(SETTINGS, checks.DelegatedAccess(DELEGATION), organization_id=ORG, account_id=ACCOUNT,
        operations=["reconcile", "verify"], trigger="schedule", run_id=run)
    assert [r["operation"] for r in manual] == [r["operation"] for r in scheduled] == ["verify", "reconcile"]
    for human, machine in zip(manual, scheduled):
        for key in ("account", "ok", "outcome", "conclusion", "findings", "counts", "scope", "requestId"):
            assert human[key] == machine[key], key
    assert {r["trigger"] for r in manual} == {"human"} and {r["actorId"] for r in manual} == {OPERATOR}
    assert {r["trigger"] for r in scheduled} == {"schedule"} and {r["actorId"] for r in scheduled} == {AUTOMATION_ACTOR}
    # A person's reconciliation writes through their own command; a delegation's is applied with its evidence.
    assert world["observed"] == [{"p_organization_id": TARGET, "p_provider_key": "twilio", "p_state": "in_sync", "p_detail": None}]
    assert world["recorded"][-1]["observations"] == [{"organizationId": TARGET, "state": "in_sync", "detail": None}]


def test_a_refused_delegation_never_reaches_the_carrier_and_its_refusal_is_recorded(world):
    # Refused while the check was starting: the runtime records it and the database keeps it as refused.
    world["refusal"] = "The person who set up this check no longer has the permission it needs."
    world["claims"] = [claim()]
    assert schedules.run_due_checks(SETTINGS) == {"claimed": 1, "no_problems": 0, "problems_found": 0, "not_completed": 0, "refused": 1}
    assert world["carrier"] == []
    assert world["recorded"][0]["result"]["conclusion"] == "refused" and world["recorded"][0]["result"]["operation"] == "verify"


def test_a_delegation_refused_when_claimed_is_counted_and_nothing_runs(world):
    # Refused by the database's own claim, which already recorded it.
    world["claims"] = [{**claim(), "refusal": "delegator_lacks_authority"}]
    assert schedules.run_due_checks(SETTINGS) == {"claimed": 1, "no_problems": 0, "problems_found": 0, "not_completed": 0, "refused": 1}
    assert world["carrier"] == [] and world["recorded"] == []


@pytest.mark.parametrize("operation", ["inspect", "resources", "history", "reveal_credential", "purchase_number", "repair"])
def test_a_delegation_runs_only_observational_checks(world, operation):
    with pytest.raises(ValidationError):
        checks.execute_check(SETTINGS, access=checks.DelegatedAccess(DELEGATION), organization_id=ORG, operation=operation,
            account_id=ACCOUNT, trigger="schedule")
    assert world["carrier"] == [] and world["recorded"] == []


def test_a_delegation_cannot_run_a_carrier_operation_beyond_its_checks(world):
    access = checks.DelegatedAccess(DELEGATION)
    for operation in ("reveal_credential", "close_subaccount", "purchase_number", "provision"):
        with pytest.raises(ValidationError):
            access.operate(SETTINGS, ACCOUNT, operation)
    assert world["carrier"] == []


def test_triggers_belong_to_their_access(world):
    with pytest.raises(ValidationError):
        checks.execute_check(SETTINGS, token="human-token", organization_id=ORG, operation="verify", account_id=ACCOUNT, trigger="schedule")
    with pytest.raises(ValidationError):
        checks.execute_check(SETTINGS, access=checks.DelegatedAccess(DELEGATION), organization_id=ORG, operation="verify", account_id=ACCOUNT, trigger="human")
    assert world["carrier"] == []


def test_completed_with_a_problem_is_distinct_from_could_not_complete(world):
    world["claims"] = [claim()]
    world["verify"] = {"ok": False, "error": "Twilio refused the request (401).", "metadata": {}}
    assert schedules.run_due_checks(SETTINGS)["problems_found"] == 1
    rejected = world["recorded"][-1]["result"]
    world["verify"] = {"ok": False, "error": "Twilio could not be reached: ConnectError", "metadata": {}, "unavailable": True}
    assert schedules.run_due_checks(SETTINGS)["not_completed"] == 1
    unreachable = world["recorded"][-1]["result"]
    assert (rejected["conclusion"], unreachable["conclusion"]) == ("problems_found", "not_completed")
    # Reconciliation waits for a clean verification instead of recording a predictable failure.
    assert world["carrier"] == ["verify", "verify"]


def test_reconciliation_drift_is_a_finding_and_an_unreachable_carrier_is_not(world, monkeypatch):
    world["remote"] = []
    results = checks.run_checks(SETTINGS, checks.DelegatedAccess(DELEGATION), organization_id=ORG, account_id=ACCOUNT,
        operations=["verify", "reconcile"], trigger="schedule")
    assert results[-1]["conclusion"] == "problems_found" and results[-1]["counts"] == {"remote_missing": 1}

    def unreachable(settings, *, account_id, operation, arguments):
        if operation == "list_subaccounts":
            raise operations.ProviderRefusedError("Twilio could not be reached: ReadTimeout")
        return {"ok": True, "metadata": {}}
    monkeypatch.setattr(operations, "run_operation", unreachable)
    results = checks.run_checks(SETTINGS, checks.DelegatedAccess(DELEGATION), organization_id=ORG, account_id=ACCOUNT,
        operations=["verify", "reconcile"], trigger="schedule")
    assert results[-1]["conclusion"] == "not_completed" and "could not be reached" in results[-1]["error"]
    assert world["recorded"][-1]["observations"] == []


def test_one_failing_delegation_does_not_stop_the_others_and_the_clock_reports_counts_only(world, monkeypatch):
    world["claims"] = [claim(), {**claim(), "delegationId": "not-a-uuid"}, claim()]
    counts = schedules.run_due_checks(SETTINGS)
    assert counts["claimed"] == 3 and counts["not_completed"] == 1 and counts["no_problems"] == 4
    monkeypatch.setattr(tick, "load_provider_operations_settings", lambda: SETTINGS)
    monkeypatch.setattr(schedules, "run_due_checks", lambda settings: {"claimed": 0})
    assert tick.handler._checks(None) == {"configured": True, "claimed": 0}
    monkeypatch.setattr(tick, "load_provider_operations_settings", lambda: None)
    assert tick.handler._checks(None) == {"configured": False}


def test_twilio_reports_an_unreachable_or_failing_carrier_as_unavailable(monkeypatch):
    credential = {"external_account_id": "AC" + "1" * 32, "credential_kind": "auth_token", "secret": "synthetic"}

    def answer(status):
        return lambda *a, **k: httpx.Response(status, json={"message": "no"}, request=httpx.Request("GET", "https://api.twilio.com"))

    def unreachable(*a, **k):
        raise httpx.ConnectError("down")

    for fake, unavailable in ((unreachable, True), (answer(503), True), (answer(429), True), (answer(401), False)):
        monkeypatch.setattr(twilio.httpx, "get", fake)
        result = twilio.verify(credential)
        assert result["ok"] is False and bool(result.get("unavailable")) is unavailable
        assert "synthetic" not in repr(result)
    monkeypatch.setattr(twilio.httpx, "get", answer(500))
    with pytest.raises(UpstreamUnavailable):
        twilio.list_subaccounts(credential)
    monkeypatch.setattr(twilio.httpx, "get", answer(403))
    with pytest.raises(UpstreamRefused) as refused:
        twilio.list_subaccounts(credential)
    assert not isinstance(refused.value, UpstreamUnavailable)
