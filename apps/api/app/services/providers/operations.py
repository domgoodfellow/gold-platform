"""Running one operation against a GOLD provider account.

**Authorization is proved before the credential is read, and it is RLS that proves it.** The
caller's own token selects the account row; `platform_provider_accounts` admits platform staff
and nobody else, so an empty answer means *not staff, or no such account* -- the same ambiguous
refusal the rest of this runtime gives. Only then does this mint the one machine token
that may read the credential.

**Reveal is explicit and audited.** Only `reveal_credential` returns a stored account credential;
its database command independently checks live platform authority and operating membership.

**Nothing here decides what a vendor operation means.** Which operations exist, and how a provider
spells them, is `app.providers`' subject; this module dispatches by name and returns the
result. Ordinary operation results never carry the account's own credential. Two values they may carry,
both belonging to a tenant's subaccount and both stored by the caller in the same act: a newly
provisioned API key's secret, and the subaccount's own signing secret.
"""

from __future__ import annotations

from dataclasses import dataclass

import httpx

from app.core.config import ProviderOperationsSettings
from app.core.db import read_provider_account_credential, record_provider_account_verification
from app.errors import DomainError, NotFoundError, ValidationError
from app.providers.providers import UpstreamRefused, operations_for


class ProviderRefusedError(DomainError):
    """The upstream provider refused, or could not be reached."""

    status = 502
    code = "provider_refused"


@dataclass(frozen=True)
class OperateCommand:
    account_id: str
    operation: str
    arguments: dict


def _caller_is_operating_member(settings: ProviderOperationsSettings, *, token: str) -> bool:
    membership = httpx.post(
        f"{settings.supabase_url}/rest/v1/rpc/caller_operating_organization_id",
        headers={"apikey": settings.supabase_publishable_key, "Authorization": f"Bearer {token}"},
        json={},
        timeout=10.0,
    )
    if membership.status_code >= 400:
        raise DomainError("That could not be completed.")
    return bool(membership.json())


def _caller_is_staff_for(settings: ProviderOperationsSettings, *, token: str, account_id: str) -> bool:
    if not _caller_is_operating_member(settings, token=token):
        return False
    response = httpx.get(
        f"{settings.supabase_url}/rest/v1/platform_provider_accounts",
        headers={"apikey": settings.supabase_publishable_key, "Authorization": f"Bearer {token}"},
        params={"id": f"eq.{account_id}", "select": "id"},
        timeout=10.0,
    )
    if response.status_code >= 400:
        raise DomainError("That could not be completed.")
    return bool(response.json())


def operate(settings: ProviderOperationsSettings, *, token: str, command: OperateCommand) -> dict:
    if not command.account_id or not command.operation:
        raise ValidationError("An account and an operation are both required.")

    if command.operation == "check_run":
        # A scheduled check's sequence, run now under the operator's own authority (ADR-061).
        from app.services.providers.checks import CallerAccess, operating_organization, run_checks
        requested = command.arguments.get("operations")
        if not isinstance(requested, list) or not all(isinstance(item, str) for item in requested):
            raise ValidationError("Choose verification, reconciliation or both.")
        return {"results": run_checks(settings, CallerAccess(token), organization_id=operating_organization(settings, token),
            account_id=command.account_id, operations=requested, trigger="human", run_id=command.arguments.get("run_id"))}

    if command.operation.startswith("check_"):
        from app.services.providers.checks import execute_check, operating_organization
        return execute_check(settings, token=token, organization_id=operating_organization(settings, token),
            operation=command.operation.removeprefix("check_"), account_id=command.account_id,
            request_id=command.arguments.get("request_id"))

    if not _caller_is_staff_for(settings, token=token, account_id=command.account_id):
        raise NotFoundError("No such provider account.")

    if command.operation == "reveal_credential":
        response = httpx.post(
            f"{settings.supabase_url}/rest/v1/rpc/reveal_provider_account_credential",
            headers={"apikey": settings.supabase_publishable_key, "Authorization": f"Bearer {token}"},
            json={"p_account_id": command.account_id},
            timeout=10.0,
        )
        if response.status_code >= 400:
            raise ValidationError("The stored credential could not be revealed.")
        secret = response.json()
        if not isinstance(secret, str) or not secret:
            raise ValidationError("No stored credential is available.")
        return {"secret": secret}

    return run_operation(settings, account_id=command.account_id, operation=command.operation, arguments=command.arguments)


def run_operation(settings: ProviderOperationsSettings, *, account_id: str, operation: str, arguments: dict) -> dict:
    """One provider operation for a caller whose authority is already proved: a person through
    `operate` above, or a platform machine delegation the database decided (ADR-061). Never Reveal:
    disclosure is `operate`'s own audited command and no adapter offers it."""
    credential = read_provider_account_credential(settings, account_id=account_id)
    if credential is None:
        raise ValidationError("That account is disabled or has no credential stored.")

    operations = operations_for(credential["provider_key"])
    if operations is None or operation not in operations:
        raise ValidationError("That operation is not available for this provider.")

    try:
        result = operations[operation](credential, arguments)
    except KeyError as missing:
        raise ValidationError(f"Missing argument: {missing.args[0]}") from missing
    except UpstreamRefused as failure:
        raise ProviderRefusedError(_redact(str(failure), credential)) from failure

    result = _redact(result, credential)

    if operation == "verify":
        record_provider_account_verification(
            settings,
            account_id=account_id,
            ok=bool(result["ok"]),
            error=result.get("error"),
            metadata=result.get("metadata") or {},
        )

    return result


def _redact(value, credential: dict):
    """A vendor response is untrusted, including errors persisted as verification metadata.

    Generated tenant secrets remain provisioning outputs; the parent credential never is.
    """
    secret = credential.get("secret")
    if isinstance(value, str):
        return value.replace(secret, "[redacted]") if secret else value
    if isinstance(value, list):
        return [_redact(item, credential) for item in value]
    if isinstance(value, dict):
        return {_redact(key, credential): _redact(item, credential) for key, item in value.items()}
    return value
