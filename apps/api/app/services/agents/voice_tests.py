"""Talking to an agent's saved draft: browsing voices, preparing a private test agent, one conversation.

**Saving and testing are separate acts.** A draft is saved by `save_ai_assistant` and needs no
provider. Only a requested test reaches one, and this module is the whole of what happens then:

  1. the caller's own token admits the test, so permission, entitlement, the draft's revision and
     the month's allowance are the database's decision (`admit_voice_agent_test`);
  2. the machine role reads the assigned account's credential, which never leaves this process;
  3. the provider's private copy of the agent is created or brought up to date, then read back and
     compared, so what is spoken to is the revision that was asked for;
  4. a short-lived token for one conversation goes back to the browser, and nothing else does.

**Creating is never repeated blindly.** An intention is written down before the provider is asked. If
the answer is lost, the next attempt looks for the agent by its reference and creates another only
once the provider has had time to show the first and does not.

A test agent holds no tool, so a conversation can change nothing in the business. It is not a
published deployment and no telephone call reaches it.

The functions here take an identity and plain arguments, so a screen, the Internal Assistant or an
approved workflow can call the same ones.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import UUID

import httpx

from app.ai.runtime import VOICE_AGENT_TEST
from app.ai.voice_agents import LANGUAGES, UnsupportedVoiceConfiguration, VoiceAgentSpec, compose
from app.core.caller import CommandFailed, call_command
from app.core.config import ProviderOperationsSettings
from app.core.db import (
    PROVIDER_ACTOR,
    PROVIDER_ROLE,
    machine_token,
    read_provider_account_credential,
    resolve_ai_runtime_assignment,
)
from app.errors import DomainError
from app.providers.providers import (
    CredentialRejected,
    MalformedAnswer,
    UpstreamBusy,
    UpstreamRefused,
    UpstreamUnavailable,
    voice_agents_for,
)

# How long an unanswered creation is looked for before it is believed never to have happened.
CREATION_SETTLES_AFTER = timedelta(minutes=2)
# A token that has started nothing by now never will.
UNUSED_AFTER = timedelta(minutes=20)

READY = "ready"
_BLOCKED = {
    "not_entitled": "This business does not have the Agent.",
    "not_configured": "Voice is not set up yet. GildOps needs to connect it.",
    "credential_failed": "Voice is unavailable. GildOps needs to reconnect it.",
    "model_unsupported": "Voice is unavailable. GildOps needs to correct its voice model.",
    "no_access": "Testing an agent needs Agent access.",
    "limit_reached": "This month's voice testing time is used up.",
}
# Reasons that stop a conversation but not looking at voices.
_TEST_ONLY = ("no_access", "limit_reached")


class VoiceProblem(DomainError):
    """A refusal whose words are safe to show and whose code a screen may act on."""

    def __init__(self, message: str, *, code: str, status: int = 409) -> None:
        super().__init__(message)
        self.code = code
        self.status = status


# --- Reaching the database ------------------------------------------------------------------


def _as_caller(settings: ProviderOperationsSettings, token: str, function: str, **arguments):
    try:
        return call_command(settings, token=token, function=function, arguments=arguments)
    except CommandFailed as failure:
        if failure.sqlstate == "42501":
            raise VoiceProblem(str(failure), code="forbidden", status=403) from None
        if failure.sqlstate == "P0001":
            raise VoiceProblem(str(failure), code="stale") from None
        if failure.sqlstate == "22023":
            raise VoiceProblem(str(failure), code="blocked") from None
        raise DomainError("That could not be completed.") from None
    except httpx.HTTPError:
        raise DomainError("That could not be completed.") from None


def _as_machine(settings: ProviderOperationsSettings, function: str, **arguments):
    """The API's own role. Never logs or repeats what the database said: only that it refused."""
    response = httpx.post(
        f"{settings.supabase_url}/rest/v1/rpc/{function}",
        headers={
            "apikey": settings.supabase_publishable_key,
            "Authorization": f"Bearer {machine_token(settings.supabase_jwt_secret, role=PROVIDER_ROLE, sub=PROVIDER_ACTOR)}",
        },
        json={f"p_{key}": value for key, value in arguments.items()},
        timeout=10.0,
    )
    if response.status_code >= 400:
        raise RuntimeError(f"{function} failed: {response.status_code}")
    return response.json() if response.content else None


# --- Whether voice works for this business ---------------------------------------------------


def _assignment(settings: ProviderOperationsSettings) -> dict | None:
    return resolve_ai_runtime_assignment(settings, capability=VOICE_AGENT_TEST)


def _standing(settings: ProviderOperationsSettings, *, token: str, organization_id: str) -> tuple[dict, dict | None, dict | None]:
    """What the database says, the assignment, and what its model supports."""
    facts = _as_caller(settings, token, "voice_agent_readiness", organization_id=organization_id)
    assignment = _assignment(settings) if facts["assigned"] else None
    vendor = voice_agents_for(assignment["provider_key"]) if assignment else None
    return facts, assignment, vendor.model_support(assignment["model"]) if vendor and assignment else None


def _state(facts: dict, support: dict | None) -> str:
    if not facts["entitled"]:
        return "not_entitled"
    if not facts["assigned"] or facts["credential"] == "missing":
        return "not_configured"
    if facts["credential"] == "failed":
        return "credential_failed"
    if support is None:
        return "model_unsupported"
    if not facts["may_test"]:
        return "no_access"
    if facts["used_seconds"] >= facts["monthly_seconds"]:
        return "limit_reached"
    return READY


def readiness(settings: ProviderOperationsSettings, *, token: str, organization_id: str) -> dict:
    facts, _, support = _standing(settings, token=token, organization_id=organization_id)
    state = _state(facts, support)
    return {
        "state": state,
        "detail": _BLOCKED.get(state),
        "browse": state == READY or state in _TEST_ONLY,
        "own_voices": facts["operating"],
        "voice_settings": list(support["settings"]) if support else [],
        # Which of the offered languages the assigned model speaks.
        "languages": [name for name, (code, _) in LANGUAGES.items() if support and (support["languages"] is None or code in support["languages"])],
        "monthly_seconds": facts["monthly_seconds"],
        "used_seconds": facts["used_seconds"],
    }


def _vendor_for(settings: ProviderOperationsSettings, *, token: str, organization_id: str):
    """The voice library this business may browse, and the key to it."""
    facts, assignment, support = _standing(settings, token=token, organization_id=organization_id)
    state = _state(facts, support)
    if state != READY and state not in _TEST_ONLY:
        raise VoiceProblem(_BLOCKED[state], code=state)
    return voice_agents_for(assignment["provider_key"]), _secret(settings, assignment["provider_account_id"]), facts["operating"]


def _secret(settings: ProviderOperationsSettings, account_id: str) -> str:
    credential = read_provider_account_credential(settings, account_id=account_id)
    if not credential or not credential.get("secret"):
        raise VoiceProblem(_BLOCKED["not_configured"], code="not_configured")
    return credential["secret"]


def provider_problem(failure: UpstreamRefused) -> VoiceProblem:
    """A provider's refusal in words for the business asking; never the provider's own."""
    if isinstance(failure, CredentialRejected):
        return VoiceProblem(_BLOCKED["credential_failed"], code="credential_failed", status=503)
    if isinstance(failure, UpstreamBusy):
        return VoiceProblem("Voice is busy right now. Try again in a minute.", code="busy", status=503)
    if isinstance(failure, (UpstreamUnavailable, MalformedAnswer)):
        return VoiceProblem("Voice could not be reached. Try again shortly.", code="unavailable", status=503)
    return VoiceProblem("The voice service did not accept this agent. Check its voice, languages and greeting.", code="refused", status=502)


# --- Voices ---------------------------------------------------------------------------------


def voices(settings: ProviderOperationsSettings, *, token: str, organization_id: str, filters: dict) -> dict:
    vendor, secret, own = _vendor_for(settings, token=token, organization_id=organization_id)
    asked = {
        key: value.strip()[:limit] if isinstance(value := filters.get(key), str) else ""
        for key, limit in (("search", 100), ("collection", 20), ("gender", 20), ("language", 10), ("cursor", 500))
    }
    try:
        return vendor.list_voices(secret, include_private=own, **asked)
    except UpstreamRefused as failure:
        raise provider_problem(failure) from None


def voice(settings: ProviderOperationsSettings, *, token: str, organization_id: str, voice_id: str) -> dict:
    vendor, secret, own = _vendor_for(settings, token=token, organization_id=organization_id)
    try:
        return {"voice": vendor.get_voice(secret, voice_id, include_private=own)}
    except UpstreamRefused as failure:
        raise provider_problem(failure) from None


# --- The words an agent is given -------------------------------------------------------------


def configuration(settings: ProviderOperationsSettings, *, token: str, organization_id: str, agent_id: str) -> dict:
    """The saved draft exactly as a test would speak it, for a person to read. Reaches no provider."""
    draft = _as_caller(settings, token, "voice_agent_configuration", organization_id=organization_id, assistant_id=agent_id)
    try:
        spec = compose(reference="review", name=draft["name"], instructions=draft["instructions"], configuration=draft["configuration"], model="")
    except UnsupportedVoiceConfiguration as problem:
        raise VoiceProblem(str(problem), code="invalid") from None
    return {"draft": draft["draft_number"], "greeting": spec.greeting, **spec.parts}


# --- A test ----------------------------------------------------------------------------------


def start_test(settings: ProviderOperationsSettings, *, token: str, organization_id: str, agent_id: str, draft: int, test_id: str) -> dict:
    facts, _, support = _standing(settings, token=token, organization_id=organization_id)
    state = _state(facts, support)
    if state not in (READY, "limit_reached"):
        raise VoiceProblem(_BLOCKED[state], code=state)
    # Reservations held by tests that have since finished are given back before the limit is judged.
    settle_open(settings, organization_id=organization_id)

    reference = str(UUID(test_id))
    _as_caller(settings, token, "admit_voice_agent_test", organization_id=organization_id, assistant_id=agent_id,
               test_id=reference, expected_draft=draft)

    binding = _as_machine(settings, "claim_voice_agent_binding", test_id=reference)
    if binding is None:
        # Somebody else, or an earlier press of the same button, is preparing this agent. The test is
        # not withdrawn, because a repeated press shares it; an unused reservation lapses by itself.
        raise VoiceProblem("This agent is already being prepared for a test. Try again in a moment.", code="busy")
    try:
        return _prepare(settings, reference, binding)
    except UpstreamRefused as failure:
        _abandon(settings, reference)
        raise provider_problem(failure) from None
    except Exception:
        _abandon(settings, reference)
        raise
    finally:
        _quietly(settings, "record_voice_agent_binding", test_id=reference, event="released")


def _prepare(settings: ProviderOperationsSettings, test_id: str, binding: dict) -> dict:
    test = _as_machine(settings, "voice_agent_test_context", test_id=test_id)
    account_id = test["provider_account_id"]
    secret = _secret(settings, account_id)
    assignment = _assignment(settings)
    # The account and model were pinned at admission; a reassignment since then is a new test's business.
    if assignment is None or assignment["provider_account_id"] != account_id:
        raise VoiceProblem("Voice was reconfigured. Start the test again.", code="stale")
    vendor = voice_agents_for(assignment["provider_key"])
    support = vendor.model_support(test["model"]) if vendor else None
    if support is None:
        raise VoiceProblem(_BLOCKED["model_unsupported"], code="model_unsupported")
    try:
        spec = compose(reference=f"gildops-{binding['id']}", name=test["name"], instructions=test["instructions"],
                       configuration=test["configuration"], model=test["model"])
    except UnsupportedVoiceConfiguration as problem:
        raise VoiceProblem(str(problem), code="invalid") from None
    if not spec.greeting:
        raise VoiceProblem("Write a greeting before testing.", code="invalid")
    spoken = {spec.language, *spec.additional_languages}
    if support["languages"] is not None and not spoken <= set(support["languages"]):
        raise VoiceProblem("The voice model does not speak every language chosen for this agent.", code="invalid")
    if vendor.get_voice(secret, spec.voice_id, include_private=bool(test["operating"])) is None:
        raise VoiceProblem("The chosen voice is no longer available. Choose another.", code="voice_unavailable")

    agent_id, version_id = synchronize(settings, vendor, secret, test_id, binding, spec)
    session = vendor.create_session(secret, agent_id, version_id=version_id)
    # Recorded before it is handed over: a conversation nobody wrote down could never be settled.
    _as_machine(settings, "issue_voice_agent_test", test_id=test_id, external_conversation_id=session["conversation_id"])
    return {"test_id": test_id, "token": session["token"], "draft": test["draft_number"], "max_seconds": spec.max_seconds}


def synchronize(settings: ProviderOperationsSettings, vendor, secret: str, test_id: str, binding: dict, spec: VoiceAgentSpec) -> tuple[str, str | None]:
    """The provider's agent, holding exactly `spec`. Returns its id and version."""

    def note(event: str, **values) -> None:
        _as_machine(settings, "record_voice_agent_binding", test_id=test_id, event=event, **values)

    agent_id = binding.get("external_agent_id")
    if agent_id is None and binding.get("creation_attempted_at"):
        agent_id = vendor.find_agent(secret, spec.reference)
        if agent_id is not None:
            note("created", external_agent_id=agent_id)
        elif datetime.now(timezone.utc) - datetime.fromisoformat(binding["creation_attempted_at"]) < CREATION_SETTLES_AFTER:
            raise VoiceProblem("The last attempt is still being confirmed. Try again in two minutes.", code="busy")

    held = None
    if agent_id is not None:
        held = vendor.get_agent(secret, agent_id)
        if held is None:
            note("missing")
            agent_id = None
        elif not vendor.matches(held, spec):
            if vendor.update_agent(secret, agent_id, spec):
                held = vendor.get_agent(secret, agent_id)
            else:
                note("missing")
                agent_id, held = None, None

    if agent_id is None:
        note("creating")
        try:
            agent_id = vendor.create_agent(secret, spec)
        except (UpstreamBusy, CredentialRejected):
            note("refused")
            raise
        except (UpstreamUnavailable, MalformedAnswer):
            raise  # It may exist. The intention stays written down for the next attempt.
        except UpstreamRefused:
            note("refused")
            raise
        note("created", external_agent_id=agent_id)
        held = vendor.get_agent(secret, agent_id)

    if held is None or not vendor.matches(held, spec):
        raise VoiceProblem("The voice service did not confirm this draft, so the test was not started. Try again.", code="unconfirmed", status=502)
    version = held.get("version_id")
    version = version if isinstance(version, str) and version else None
    note("synchronized", configuration_hash=vendor.configuration_hash(spec), external_version_id=version)
    return agent_id, version


def _quietly(settings: ProviderOperationsSettings, function: str, **arguments) -> None:
    """Tidying that must not replace the outcome being reported. A lease and a reservation both lapse."""
    try:
        _as_machine(settings, function, **arguments)
    except (RuntimeError, httpx.HTTPError):
        pass


def _abandon(settings: ProviderOperationsSettings, test_id: str) -> None:
    _quietly(settings, "settle_voice_agent_test", test_id=test_id, state="failed")


# --- What a test used ------------------------------------------------------------------------


def end_test(settings: ProviderOperationsSettings, *, token: str, organization_id: str, test_id: str) -> dict:
    """The person's side is over. Records what the provider reports, if it is ready to say."""
    reference = str(UUID(test_id))
    if _as_caller(settings, token, "end_voice_agent_test", organization_id=organization_id, test_id=reference) is not True:
        raise VoiceProblem("Test unavailable.", code="forbidden", status=403)
    test = _as_machine(settings, "voice_agent_test_context", test_id=reference)
    state = _settle(settings, test) if test["state"] == "issued" else test["state"]
    after = _as_machine(settings, "voice_agent_test_context", test_id=reference)
    return {"settled": state != "issued", "reported_seconds": after["reported_seconds"]}


def settle_open(settings: ProviderOperationsSettings, *, organization_id: str) -> None:
    for test in _as_machine(settings, "open_voice_agent_tests", organization_id=organization_id) or []:
        try:
            _settle(settings, test)
        except (UpstreamRefused, VoiceProblem, RuntimeError, httpx.HTTPError):
            continue  # Its reservation stands until the provider can be asked again.


def _settle(settings: ProviderOperationsSettings, test: dict) -> str:
    credential = read_provider_account_credential(settings, account_id=test["provider_account_id"])
    vendor = voice_agents_for(credential["provider_key"]) if credential else None
    if vendor is None:
        return "issued"
    try:
        reported = vendor.conversation(credential["secret"], test["external_conversation_id"])
    except UpstreamRefused:
        return "issued"
    stale = datetime.now(timezone.utc) - datetime.fromisoformat(test["created_at"]) > UNUSED_AFTER
    status = reported["status"] if reported else "absent"
    if reported and status == "done" and reported["seconds"] is not None:
        state, seconds = "ended", reported["seconds"]
    elif reported and status == "failed":
        state, seconds = "failed", reported["seconds"]
    elif stale and status in ("absent", "initiated"):
        state, seconds = "unused", None
    else:
        state, seconds = "issued", None
    return _as_machine(settings, "settle_voice_agent_test", test_id=test["id"], state=state, provider_status=status,
                       seconds=seconds, evidence=reported["evidence"] if reported else None)
