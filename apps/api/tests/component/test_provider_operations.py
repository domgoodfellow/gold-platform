"""Acting on a GOLD-owned provider account: who may ask, and what may leave.

What Postgres decides -- that `read_provider_account_credential` is executable by no signed-in
role, and that `record_provider_account_verification` is not either -- is proven against a real
database by `apps/web/tests/integration/database/provider-accounts.test.ts`. What belongs here is the half that is a
fact about this process: authorization is proved before the credential is read, a refused caller
never reaches a vendor, a verification is recorded by this runtime, and no response carries the
credential.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from app.core.config import ProviderOperationsSettings
from app.errors import NotFoundError, ValidationError
from app.services.providers import operations as ops
from app.services.providers.operations import OperateCommand, ProviderRefusedError, operate
from app.providers.twilio import accounts as twilio

SETTINGS = ProviderOperationsSettings(
    supabase_url="http://db.test", supabase_publishable_key="anon", supabase_jwt_secret="signing"
)
ACCOUNT = "44444444-4444-4444-8444-444444444444"
SECRET = "the-parent-credential"
CREDENTIAL = {
    "provider_key": "twilio",
    "external_account_id": "AC" + "a" * 32,
    "credential_kind": "api_key",
    "credential_identifier": "SK" + "b" * 32,
    "secret": SECRET,
}


class _Response:
    def __init__(self, status: int, body) -> None:
        self.status_code = status
        self._body = body
        self.text = str(body)

    def json(self):
        return self._body


def _as(monkeypatch, *, staff: bool, credential=CREDENTIAL, recorded=None, upstream=None):
    """`httpx` is one module, so one fake `get` answers both the staff check and the vendor."""

    monkeypatch.setattr(ops, "_caller_is_operating_member", lambda *a, **k: True)

    def get(url, **kwargs):
        if url.startswith("http://db.test"):
            return _Response(200, [{"id": ACCOUNT}] if staff else [])
        if upstream is None:
            pytest.fail("no upstream call expected")
        return upstream(url, **kwargs)

    monkeypatch.setattr(ops.httpx, "get", get)
    reads: list[str] = []

    def read(settings, *, account_id):
        reads.append(account_id)
        return credential

    monkeypatch.setattr(ops, "read_provider_account_credential", read)
    monkeypatch.setattr(
        ops,
        "record_provider_account_verification",
        lambda settings, **kw: (recorded if recorded is not None else []).append(kw),
    )
    return reads


def test_a_caller_who_is_not_staff_never_causes_the_credential_to_be_read(monkeypatch) -> None:
    reads = _as(monkeypatch, staff=False)

    with pytest.raises(NotFoundError):
        operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "verify", {}))

    assert reads == []


def test_an_unknown_operation_is_refused_before_any_upstream_call(monkeypatch) -> None:
    _as(monkeypatch, staff=True)

    with pytest.raises(ValidationError):
        operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "delete_everything", {}))


def test_an_account_with_no_usable_credential_is_a_validation_refusal(monkeypatch) -> None:
    _as(monkeypatch, staff=True, credential=None)

    with pytest.raises(ValidationError):
        operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "verify", {}))


def test_a_working_parent_is_recorded_verified_and_the_result_carries_no_secret(monkeypatch) -> None:
    recorded: list[dict] = []
    seen: dict = {}

    def upstream(url, auth=None, params=None, timeout=None):
        seen["auth"] = auth
        return _Response(
            200,
            {"status": "active", "friendly_name": "GOLD", "type": "Full", "owner_account_sid": CREDENTIAL["external_account_id"]},
        )

    _as(monkeypatch, staff=True, recorded=recorded, upstream=upstream)

    result = operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "verify", {}))

    assert result["ok"] is True
    assert SECRET not in str(result)
    # An API key authenticates as itself, not as the account.
    assert seen["auth"] == (CREDENTIAL["credential_identifier"], SECRET)
    assert recorded == [{"account_id": ACCOUNT, "ok": True, "error": None, "metadata": result["metadata"]}]


def test_a_refused_credential_is_recorded_failed_with_the_providers_own_words(monkeypatch) -> None:
    recorded: list[dict] = []
    _as(monkeypatch, staff=True, recorded=recorded, upstream=lambda url, **k: _Response(401, "Authenticate"))

    result = operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "verify", {}))

    assert result["ok"] is False
    assert "401" in result["error"] and "Authenticate" in result["error"]
    assert recorded[0]["ok"] is False
    assert SECRET not in str(recorded)


def test_a_subaccount_is_not_accepted_as_a_parent(monkeypatch) -> None:
    recorded: list[dict] = []
    _as(
        monkeypatch,
        staff=True,
        recorded=recorded,
        upstream=lambda url, **k: _Response(200, {"status": "active", "owner_account_sid": "AC" + "c" * 32}),
    )

    result = operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "verify", {}))

    assert result["ok"] is False
    assert "subaccount" in result["error"]


def test_listing_follows_pages_and_leaves_out_the_parent(monkeypatch) -> None:
    parent = CREDENTIAL["external_account_id"]
    pages = [
        {"accounts": [{"sid": parent}, {"sid": "ACone", "friendly_name": "gold-org-1", "status": "active"}], "next_page_uri": "/2010-04-01/Accounts.json?Page=1"},
        {"accounts": [{"sid": "ACtwo", "friendly_name": "other", "status": "suspended"}]},
    ]
    _as(monkeypatch, staff=True, upstream=lambda url, **k: _Response(200, pages.pop(0)))

    result = operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "list_subaccounts", {}))

    assert [row["sid"] for row in result["subaccounts"]] == ["ACone", "ACtwo"]


def test_verification_reports_whether_this_credential_is_shown_signing_secrets(monkeypatch) -> None:
    parent = CREDENTIAL["external_account_id"]
    for body, readable in (
        ({"status": "active", "owner_account_sid": parent}, False),
        ({"status": "active", "owner_account_sid": parent, "auth_token": "parent-token"}, True),
    ):
        recorded: list[dict] = []
        _as(monkeypatch, staff=True, recorded=recorded, upstream=lambda url, _b=body, **k: _Response(200, _b))

        result = operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "verify", {}))

        assert result["ok"] is True
        assert result["metadata"]["signing_secrets_readable"] is readable
        # Only the answer is kept: the token itself never leaves this process.
        assert "parent-token" not in str(result) and "parent-token" not in str(recorded)


def test_a_subaccount_is_returned_even_when_its_signing_secret_is_withheld(monkeypatch) -> None:
    _as(monkeypatch, staff=True)
    monkeypatch.setattr(twilio.httpx, "post", lambda *a, **k: _Response(201, {"sid": "AC" + "d" * 32, "auth_token": None}))

    result = operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "create_subaccount", {"friendly_name": "gold-org-1"}))

    assert result == {"sid": "AC" + "d" * 32, "signing_secret": None}


def test_a_disclosed_signing_secret_is_returned_with_the_new_subaccount(monkeypatch) -> None:
    _as(monkeypatch, staff=True)
    monkeypatch.setattr(twilio.httpx, "post", lambda *a, **k: _Response(201, {"sid": "AC" + "d" * 32, "auth_token": "sub-token"}))

    result = operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "create_subaccount", {"friendly_name": "gold-org-1"}))

    assert result["signing_secret"] == "sub-token"


def test_a_withheld_signing_secret_is_refused_with_what_to_do(monkeypatch) -> None:
    parent = CREDENTIAL["external_account_id"]
    _as(
        monkeypatch,
        staff=True,
        upstream=lambda url, **k: _Response(200, {"sid": "AC" + "d" * 32, "status": "active", "owner_account_sid": parent}),
    )

    with pytest.raises(ProviderRefusedError) as raised:
        operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "subaccount_signing_secret", {"subaccount_sid": "AC" + "d" * 32}))

    assert "Auth Token" in str(raised.value)


def test_another_parents_subaccount_never_yields_its_secret(monkeypatch) -> None:
    _as(
        monkeypatch,
        staff=True,
        upstream=lambda url, **k: _Response(200, {"status": "active", "owner_account_sid": "AC" + "c" * 32, "auth_token": "theirs"}),
    )

    with pytest.raises(ProviderRefusedError) as raised:
        operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "subaccount_signing_secret", {"subaccount_sid": "AC" + "d" * 32}))

    assert "theirs" not in str(raised.value)


def test_finding_by_name_keeps_only_open_subaccounts_this_parent_owns(monkeypatch) -> None:
    parent = CREDENTIAL["external_account_id"]
    seen: dict = {}

    def upstream(url, params=None, **k):
        seen["params"] = params
        return _Response(
            200,
            {
                "accounts": [
                    {"sid": parent, "friendly_name": "gold-org-1", "owner_account_sid": parent, "status": "active"},
                    {"sid": "ACmine", "friendly_name": "gold-org-1", "owner_account_sid": parent, "status": "active"},
                    {"sid": "ACclosed", "friendly_name": "gold-org-1", "owner_account_sid": parent, "status": "closed"},
                    {"sid": "ACtheirs", "friendly_name": "gold-org-1", "owner_account_sid": "AC" + "c" * 32, "status": "active"},
                    {"sid": "ACother", "friendly_name": "gold-org-2", "owner_account_sid": parent, "status": "active"},
                ]
            },
        )

    _as(monkeypatch, staff=True, upstream=upstream)

    result = operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "find_subaccounts", {"friendly_name": "gold-org-1"}))

    assert seen["params"]["FriendlyName"] == "gold-org-1"
    assert result == {"subaccounts": [{"sid": "ACmine", "friendly_name": "gold-org-1", "status": "active"}]}


def test_an_upstream_refusal_on_a_write_is_a_502_not_an_internal_error(monkeypatch) -> None:
    _as(monkeypatch, staff=True)
    monkeypatch.setattr(twilio.httpx, "post", lambda *a, **k: _Response(403, "not permitted"))

    with pytest.raises(ProviderRefusedError) as raised:
        operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "create_subaccount", {"friendly_name": "x"}))

    assert raised.value.status == 502


def test_a_missing_argument_is_a_validation_refusal(monkeypatch) -> None:
    _as(monkeypatch, staff=True)

    with pytest.raises(ValidationError):
        operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "create_api_key", {}))


def test_the_domain_module_names_no_vendor() -> None:
    source = Path(ops.__file__).read_text(encoding="utf-8").lower()
    assert "twilio" not in source.replace("app.providers", "")


@pytest.mark.parametrize("uppercase_hex", [False, True])
def test_parent_secret_cannot_be_read_through_the_subaccount_operation(monkeypatch, uppercase_hex):
    _as(monkeypatch, staff=True)
    parent = CREDENTIAL["external_account_id"]
    if uppercase_hex:
        parent = "AC" + parent[2:].upper()
    with pytest.raises(ProviderRefusedError, match="parent account"):
        operate(SETTINGS, token="t", command=OperateCommand(
            ACCOUNT, "subaccount_signing_secret", {"subaccount_sid": parent}))


@pytest.mark.parametrize("uppercase_hex", [False, True])
@pytest.mark.parametrize("operation,arguments", [
    ("create_api_key", {"friendly_name": "test"}),
    ("create_twiml_app", {"friendly_name": "test", "voice_url": "https://api.test/voice"}),
])
def test_parent_is_never_a_provisioning_subaccount(monkeypatch, operation, arguments, uppercase_hex):
    _as(monkeypatch, staff=True)
    parent = CREDENTIAL["external_account_id"]
    if uppercase_hex:
        parent = "AC" + parent[2:].upper()
    with pytest.raises(ProviderRefusedError, match="parent account"):
        operate(SETTINGS, token="t", command=OperateCommand(
            ACCOUNT, operation, {**arguments, "subaccount_sid": parent}))


def test_missing_operating_membership_refuses_before_credential_read(monkeypatch):
    reads = _as(monkeypatch, staff=True)
    monkeypatch.setattr(ops, "_caller_is_operating_member", lambda *a, **k: False)
    with pytest.raises(NotFoundError):
        operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "verify", {}))
    assert reads == []


def test_reveal_uses_the_callers_audited_command_without_a_machine_credential_read(monkeypatch):
    reads = _as(monkeypatch, staff=True)
    seen = []
    def post(url, **kwargs):
        seen.append((url, kwargs))
        return _Response(200, SECRET)
    monkeypatch.setattr(ops.httpx, "post", post)
    result = operate(SETTINGS, token="caller-token", command=OperateCommand(ACCOUNT, "reveal_credential", {}))
    assert result == {"secret": SECRET}
    assert reads == []
    assert seen[0][0].endswith('/rpc/reveal_provider_account_credential')
    assert seen[0][1]['headers']['Authorization'] == 'Bearer caller-token'
    assert seen[0][1]['json'] == {'p_account_id': ACCOUNT}


def test_failed_reveal_never_returns_database_diagnostics(monkeypatch):
    _as(monkeypatch, staff=True)
    monkeypatch.setattr(ops.httpx, "post", lambda *a, **k: _Response(403, SECRET))
    with pytest.raises(ValidationError) as failure:
        operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "reveal_credential", {}))
    assert SECRET not in str(failure.value)


def test_echoed_credential_is_scrubbed_before_verification_is_returned_or_stored(monkeypatch):
    recorded = []
    _as(monkeypatch, staff=True, recorded=recorded,
        upstream=lambda *a, **k: _Response(401, 'Invalid credential: ' + SECRET))
    result = operate(SETTINGS, token="t", command=OperateCommand(ACCOUNT, "verify", {}))
    assert SECRET not in str(result) and SECRET not in str(recorded)
    assert '[redacted]' in result['error']


def test_operating_membership_check_uses_the_callers_token_and_fails_closed(monkeypatch):
    replies = iter([_Response(200, None), _Response(200, 'operating-id'), _Response(500, {})])
    seen = []
    def post(url, **kwargs):
        seen.append(kwargs['headers']['Authorization'])
        return next(replies)
    monkeypatch.setattr(ops.httpx, 'post', post)
    assert ops._caller_is_operating_member(SETTINGS, token='t') is False
    assert ops._caller_is_operating_member(SETTINGS, token='t') is True
    with pytest.raises(ops.DomainError):
        ops._caller_is_operating_member(SETTINGS, token='t')
    assert seen == ['Bearer t'] * 3
