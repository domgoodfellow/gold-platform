"""Voice agents end to end inside this process: the adapter's requests, the service's order and the endpoint.

Every provider answer is made up and every database command is a stand-in, so nothing here is
evidence about ElevenLabs itself. What is held is what GildOps sends, refuses and never repeats.
"""

from __future__ import annotations

import io
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest

import api.commands.ai.voice as endpoint
from app.ai.voice_agents import PLATFORM_RULES, UnsupportedVoiceConfiguration, compose
from app.core.caller import CommandFailed
from app.core.config import ProviderOperationsSettings
from app.providers.elevenlabs import accounts, agents, base
from app.providers.providers import CredentialRejected, MalformedAnswer, UpstreamBusy, UpstreamRefused, UpstreamUnavailable, operations_for
from app.services.agents import voice_tests

KEY = "synthetic-key-value"
SETTINGS = ProviderOperationsSettings(supabase_url="http://db.test", supabase_publishable_key="public", supabase_jwt_secret="machine")
ORG, AGENT, ACCOUNT = (str(uuid4()) for _ in range(3))
VOICE = {"voice_id": "v1", "name": "Sarah", "category": "premade", "labels": {"gender": "female"}, "preview_url": "https://audio.test/v1.mp3"}
CONFIGURATION = {"channel": "voice", "voice": {"voiceId": "v1", "language": "en", "additionalLanguages": ["fr-CA"], "greeting": "Hello.", "greetings": {"fr-CA": "Bonjour.", "es": "Hola."}, "stability": 0.4, "maxTestSeconds": 180}}


def spec(**changes):
    values = {"reference": "gildops-b", "name": "Alex", "instructions": "Answer calls.", "configuration": CONFIGURATION, "model": "eleven_flash_v2_5", **changes}
    return compose(**values)


class Provider:
    """ElevenLabs as far as these requests go: it stores agents and says what it was asked."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, str]] = []
        self.agents: dict[str, dict] = {}
        self.voices = [VOICE]
        self.fail: dict[tuple[str, str], object] = {}
        self.conversation: dict | None = {"status": "done", "metadata": {"call_duration_secs": 42, "cost": 7}}
        self.headers: list[dict] = []

    def __call__(self, method, url, *, headers, params=None, json=None, timeout, follow_redirects):
        path = url.removeprefix(base.ELEVENLABS)
        self.asked.append((method, path))
        self.headers.append(headers)
        self.params = params
        failure = self.fail.get((method, path))
        if isinstance(failure, Exception):
            raise failure
        if failure is not None:
            return failure
        request = httpx.Request(method, url)
        if path == "/v2/voices":
            return httpx.Response(200, json={"voices": self.voices, "has_more": True, "next_page_token": "next"}, request=request)
        if path.startswith("/v1/voices/"):
            found = [voice for voice in self.voices if voice["voice_id"] == path.rsplit("/", 1)[1]]
            return httpx.Response(200, json=found[0]) if found else httpx.Response(404, json={"detail": {"code": "voice_not_found"}})
        if path == "/v1/convai/agents/create":
            identifier = f"agent-{len(self.agents) + 1}"
            self.agents[identifier] = {**json, "agent_id": identifier, "version_id": "1"}
            return httpx.Response(200, json={"agent_id": identifier})
        if path == "/v1/convai/agents":
            return httpx.Response(200, json={"agents": [{"agent_id": key, "tags": value["tags"]} for key, value in self.agents.items()]})
        if path.startswith("/v1/convai/agents/"):
            identifier = path.rsplit("/", 1)[1]
            if identifier not in self.agents:
                return httpx.Response(404, json={})
            if method == "PATCH":
                self.agents[identifier] = {**json, "agent_id": identifier, "version_id": str(int(self.agents[identifier]["version_id"]) + 1)}
            return httpx.Response(200, json=self.agents[identifier])
        if path == "/v1/convai/conversation/token":
            return httpx.Response(200, json={"token": "short-lived", "conversation_id": f"conversation-{len(self.asked)}"})
        if path.startswith("/v1/convai/conversations/"):
            return httpx.Response(200, json=self.conversation) if self.conversation else httpx.Response(404, json={})
        raise AssertionError(f"Unexpected request: {method} {path}")

    def count(self, method: str, path: str) -> int:
        return self.asked.count((method, path))


@pytest.fixture
def provider(monkeypatch):
    fake = Provider()
    monkeypatch.delenv("ELEVENLABS_API_BASE", raising=False)
    monkeypatch.setattr(base.httpx, "request", fake)
    return fake


def refusal(status: int, code: str, message: str = "") -> httpx.Response:
    return httpx.Response(status, json={"detail": {"code": code, "message": message}})


# --- what an agent is told ---------------------------------------------------------------------


def test_the_same_draft_always_composes_the_same_words_and_the_platform_has_the_last_of_them() -> None:
    first, second = spec(), spec()
    assert first == second
    assert first.prompt.index("Answer calls.") < first.prompt.index(PLATFORM_RULES[0])
    assert first.prompt.endswith(PLATFORM_RULES[-1])
    assert "Canadian French" in first.prompt
    # A greeting written for a language that is not switched on is not sent.
    assert first.additional_languages == {"fr": "Bonjour."}


def test_a_language_gildops_does_not_offer_is_refused_in_words() -> None:
    with pytest.raises(UnsupportedVoiceConfiguration, match="not supported"):
        spec(configuration={"voice": {"language": "de"}})


# --- the adapter -------------------------------------------------------------------------------


def test_the_agent_is_private_bounded_and_holds_no_tool_that_acts() -> None:
    sent = agents.payload(spec())
    assert sent["platform_settings"]["auth"] == {"enable_auth": True}
    assert sent["platform_settings"]["privacy"]["record_voice"] is False
    assert sent["conversation_config"]["conversation"]["max_duration_seconds"] == 180
    prompt = sent["conversation_config"]["agent"]["prompt"]
    assert prompt["tool_ids"] == [] and set(prompt["built_in_tools"]) == {"end_call", "language_detection"}
    assert sent["conversation_config"]["tts"] == {"voice_id": "v1", "model_id": "eleven_flash_v2_5", "stability": 0.4}


def test_a_setting_the_model_does_not_take_is_not_sent() -> None:
    assert "stability" not in agents.payload(spec(model="eleven_v4_turbo"))["conversation_config"]["tts"]


def test_verifying_reads_twice_and_starts_nothing(provider) -> None:
    assert operations_for("elevenlabs")["verify"]({"secret": KEY}, {}) == {"ok": True, "error": None, "metadata": {"voices": True, "agents": True}}
    assert provider.asked == [("GET", "/v2/voices"), ("GET", "/v1/convai/agents")]
    assert provider.headers[0] == {"xi-api-key": KEY}


def test_an_invalid_missing_or_limited_key_is_said_without_repeating_it(provider) -> None:
    provider.fail[("GET", "/v2/voices")] = refusal(401, "invalid_api_key", f"Invalid key {KEY}")
    answer = accounts.verify({"secret": KEY})
    assert answer["ok"] is False and "invalid_api_key" in answer["error"] and KEY not in answer["error"]
    provider.fail = {("GET", "/v1/convai/agents"): refusal(403, "insufficient_permissions")}
    assert "Reading agents" in accounts.verify({"secret": KEY})["error"]
    assert accounts.verify({"secret": None})["ok"] is False


@pytest.mark.parametrize(
    ("answer", "kind"),
    [
        (refusal(401, "invalid_api_key"), CredentialRejected),
        (refusal(429, "rate_limit_exceeded"), UpstreamBusy),
        (refusal(503, "system_busy"), UpstreamUnavailable),
        (httpx.Response(422, json={"detail": [{"loc": ["body", "voice"], "msg": "bad"}]}), UpstreamRefused),
        (httpx.Response(200, content=b"<html>"), MalformedAnswer),
        (httpx.ConnectTimeout("slow"), UpstreamUnavailable),
    ],
)
def test_each_kind_of_failure_keeps_its_meaning(provider, answer, kind) -> None:
    provider.fail[("GET", "/v2/voices")] = answer
    with pytest.raises(UpstreamRefused) as caught:
        base.request(KEY, "GET", "/v2/voices")
    assert type(caught.value) is kind


def test_only_this_machine_can_stand_in_for_the_provider(monkeypatch) -> None:
    monkeypatch.setenv("ELEVENLABS_API_BASE", "https://elsewhere.test")
    assert base.api_base() == base.ELEVENLABS
    monkeypatch.setenv("ELEVENLABS_API_BASE", "http://127.0.0.1:9999/")
    assert base.api_base() == "http://127.0.0.1:9999"


def test_a_voice_made_in_the_shared_account_is_shown_only_to_the_operating_business(provider) -> None:
    provider.voices = [VOICE, {"voice_id": "mine", "name": "Founder", "category": "cloned", "is_owner": True}]
    asked = {"search": "", "collection": "standard", "gender": "", "language": "", "cursor": ""}
    assert [voice["id"] for voice in agents.list_voices(KEY, include_private=False, **asked)["voices"]] == ["v1"]
    assert agents.get_voice(KEY, "mine", include_private=False) is None
    assert agents.get_voice(KEY, "mine", include_private=True)["name"] == "Founder"
    calls = len(provider.asked)
    assert agents.list_voices(KEY, include_private=False, **{**asked, "collection": "own"}) == {"voices": [], "next_cursor": None}
    assert len(provider.asked) == calls


def test_filters_and_pages_are_passed_on_and_an_unsafe_sample_is_dropped(provider) -> None:
    provider.voices = [{**VOICE, "preview_url": "javascript:alert(1)"}]
    page = agents.list_voices(KEY, include_private=False, search="sar", collection="library", gender="female", language="fr", cursor="abc")
    assert page["next_cursor"] == "next" and page["voices"][0]["preview_url"] is None
    assert provider.params | {"search": "sar", "voice_type": "community", "gender": "female", "language": "fr", "next_page_token": "abc"} == provider.params


# --- the service -------------------------------------------------------------------------------


class Database:
    """The admission, lease, binding and settlement commands, in the shape the migration gives them."""

    def __init__(self) -> None:
        self.facts = {"entitled": True, "may_test": True, "assigned": True, "credential": "verified", "operating": False, "monthly_seconds": 3600, "used_seconds": 0}
        self.assignment = {"provider_key": "elevenlabs", "provider_account_id": ACCOUNT, "model": "eleven_flash_v2_5"}
        self.credential = {"provider_key": "elevenlabs", "secret": KEY}
        self.binding: dict = {"id": "b", "external_agent_id": None, "creation_attempted_at": None}
        self.leased = False
        self.tests: dict[str, dict] = {}
        self.events: list[str] = []
        self.configuration = CONFIGURATION
        self.refuse: CommandFailed | None = None

    def caller(self, settings, *, token, function, arguments):
        if function == "voice_agent_readiness":
            return self.facts
        if self.refuse:
            raise self.refuse
        if function == "voice_agent_configuration":
            return {"name": "Alex", "draft_number": 3, "instructions": "Answer calls.", "configuration": self.configuration}
        if function == "admit_voice_agent_test":
            self.tests[arguments["test_id"]] = {
                "id": arguments["test_id"], "provider_account_id": ACCOUNT, "model": self.assignment["model"], "draft_number": arguments["expected_draft"], "name": "Alex",
                "instructions": "Answer calls.", "configuration": self.configuration, "operating": False, "state": "preparing", "reported_seconds": None,
                "external_conversation_id": None, "created_at": datetime.now(timezone.utc).isoformat(),
            }
            return arguments["test_id"]
        if function == "end_voice_agent_test":
            return arguments["test_id"] in self.tests
        raise AssertionError(function)

    def machine(self, settings, function, **a):
        test = self.tests.get(a.get("test_id", ""))
        if function == "claim_voice_agent_binding":
            if self.leased:
                return None
            self.leased = True
            return dict(self.binding)
        if function == "voice_agent_test_context":
            return dict(test)
        if function == "record_voice_agent_binding":
            self.events.append(a["event"])
            if a["event"] == "creating":
                self.binding["creation_attempted_at"] = datetime.now(timezone.utc).isoformat()
            elif a["event"] == "created":
                self.binding.update(external_agent_id=a["external_agent_id"], creation_attempted_at=None)
            elif a["event"] in ("missing", "refused"):
                self.binding.update(external_agent_id=None, creation_attempted_at=None)
            elif a["event"] == "released":
                self.leased = False
            return None
        if function == "issue_voice_agent_test":
            test.update(state="issued", external_conversation_id=a["external_conversation_id"])
            return None
        if function == "settle_voice_agent_test":
            test.update(state=a["state"], reported_seconds=a.get("seconds"), evidence=a.get("evidence"))
            return a["state"]
        if function == "open_voice_agent_tests":
            return [dict(row) for row in self.tests.values() if row["state"] == "issued"]
        raise AssertionError(function)


@pytest.fixture
def database(monkeypatch):
    fake = Database()
    monkeypatch.setattr(voice_tests, "call_command", fake.caller)
    monkeypatch.setattr(voice_tests, "_as_machine", fake.machine)
    monkeypatch.setattr(voice_tests, "resolve_ai_runtime_assignment", lambda settings, capability: fake.assignment)
    monkeypatch.setattr(voice_tests, "read_provider_account_credential", lambda settings, account_id: fake.credential)
    return fake


def start(test_id: str | None = None) -> dict:
    return voice_tests.start_test(SETTINGS, token="callers", organization_id=ORG, agent_id=AGENT, draft=3, test_id=test_id or str(uuid4()))


CREATE = ("POST", "/v1/convai/agents/create")


def test_a_test_creates_one_agent_checks_it_and_hands_over_only_a_token(provider, database) -> None:
    answer = start()
    assert set(answer) == {"test_id", "token", "draft", "max_seconds"} and answer["draft"] == 3
    assert database.events == ["creating", "created", "synchronized", "released"]
    assert KEY not in json.dumps(answer) and "agent-1" not in json.dumps(answer)

    # The same draft again: nothing is created or changed, only a new conversation is opened.
    start()
    assert provider.count(*CREATE) == 1 and not any(method == "PATCH" for method, _ in provider.asked)

    # A changed draft updates the same private agent.
    database.configuration = {**CONFIGURATION, "voice": {**CONFIGURATION["voice"], "greeting": "Good morning."}}
    start()
    assert provider.count(*CREATE) == 1 and provider.count("PATCH", "/v1/convai/agents/agent-1") == 1
    assert provider.agents["agent-1"]["conversation_config"]["agent"]["first_message"] == "Good morning."


def test_an_unanswered_creation_is_looked_for_and_never_repeated_blindly(provider, database) -> None:
    provider.fail[CREATE] = httpx.ReadTimeout("no answer")
    with pytest.raises(voice_tests.VoiceProblem) as caught:
        start()
    assert caught.value.code == "unavailable" and database.binding["creation_attempted_at"]

    # Not visible yet: the next attempt waits rather than making a second agent.
    provider.fail = {}
    with pytest.raises(voice_tests.VoiceProblem) as caught:
        start()
    assert caught.value.code == "busy" and provider.count(*CREATE) == 1

    # It did exist after all, so it is adopted.
    provider.agents["agent-9"] = {**agents.payload(spec()), "agent_id": "agent-9", "version_id": "1"}
    start()
    assert database.binding["external_agent_id"] == "agent-9" and provider.count(*CREATE) == 1


def test_a_creation_that_never_happened_is_made_once_enough_time_has_passed(provider, database) -> None:
    database.binding["creation_attempted_at"] = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
    start()
    assert provider.count(*CREATE) == 1


def test_a_refused_creation_may_be_tried_again_and_its_reservation_is_given_back(provider, database) -> None:
    provider.fail[CREATE] = refusal(429, "rate_limit_exceeded")
    with pytest.raises(voice_tests.VoiceProblem) as caught:
        start()
    assert caught.value.code == "busy"
    assert database.binding["creation_attempted_at"] is None and database.leased is False
    assert [test["state"] for test in database.tests.values()] == ["failed"]
    provider.fail = {}
    start()
    assert provider.count(*CREATE) == 2


def test_an_agent_deleted_at_the_provider_is_made_again(provider, database) -> None:
    database.binding["external_agent_id"] = "gone"
    start()
    assert database.events[:3] == ["missing", "creating", "created"]


def test_two_at_once_prepare_one_agent(provider, database) -> None:
    database.leased = True
    with pytest.raises(voice_tests.VoiceProblem) as caught:
        start()
    assert caught.value.code == "busy" and provider.asked == []


def test_an_agent_that_does_not_come_back_as_asked_is_not_spoken_to(provider, database, monkeypatch) -> None:
    monkeypatch.setattr(agents, "matches", lambda held, wanted: False)
    with pytest.raises(voice_tests.VoiceProblem) as caught:
        start()
    assert caught.value.code == "unconfirmed"
    assert provider.count("GET", "/v1/convai/conversation/token") == 0


def test_what_the_provider_holds_differently_is_noticed() -> None:
    held = agents.payload(spec())
    assert agents.matches(held, spec())
    for change in ({"greeting": "Other"}, {"maxTestSeconds": 60}, {"voiceId": "v2"}, {"stability": 0.9}, {"additionalLanguages": []}):
        assert not agents.matches(held, spec(configuration={"voice": {**CONFIGURATION["voice"], **change}})), change
    held["platform_settings"]["auth"]["enable_auth"] = False
    assert not agents.matches(held, spec())


@pytest.mark.parametrize(
    ("change", "code"),
    [
        ({"entitled": False}, "not_entitled"),
        ({"assigned": False}, "not_configured"),
        ({"credential": "missing"}, "not_configured"),
        ({"credential": "failed"}, "credential_failed"),
        ({"may_test": False}, "no_access"),
    ],
)
def test_what_is_missing_is_named_and_nothing_is_asked_of_the_provider(provider, database, change, code) -> None:
    database.facts |= change
    assert voice_tests.readiness(SETTINGS, token="callers", organization_id=ORG)["state"] == code
    with pytest.raises(voice_tests.VoiceProblem) as caught:
        start()
    assert caught.value.code == code and provider.asked == [] and database.tests == {}


def test_readiness_never_says_whose_account_or_which_model(database) -> None:
    answer = json.dumps(voice_tests.readiness(SETTINGS, token="callers", organization_id=ORG))
    assert "eleven" not in answer and ACCOUNT not in answer and KEY not in answer


def test_the_databases_refusals_reach_the_person_with_their_kind(provider, database) -> None:
    for sqlstate, code in (("42501", "forbidden"), ("P0001", "stale"), ("22023", "blocked")):
        database.refuse = CommandFailed("Said plainly.", sqlstate=sqlstate)
        with pytest.raises(voice_tests.VoiceProblem, match="Said plainly.") as caught:
            start()
        assert caught.value.code == code
    assert provider.asked == []


def test_a_voice_that_has_gone_or_a_language_the_model_lacks_stops_the_test(provider, database) -> None:
    provider.voices = []
    with pytest.raises(voice_tests.VoiceProblem) as caught:
        start()
    assert caught.value.code == "voice_unavailable"
    database.assignment["model"] = "eleven_flash_v2"
    with pytest.raises(voice_tests.VoiceProblem, match="does not speak every language"):
        start()
    assert provider.count(*CREATE) == 0


def test_a_rejected_key_is_never_blamed_on_the_business_or_shown(provider, database) -> None:
    provider.fail[("GET", "/v1/voices/v1")] = refusal(401, "invalid_api_key", KEY)
    with pytest.raises(voice_tests.VoiceProblem) as caught:
        start()
    assert caught.value.code == "credential_failed" and KEY not in str(caught.value)


def test_a_finished_test_records_what_was_reported_and_invents_nothing(provider, database) -> None:
    ended = lambda test: voice_tests.end_test(SETTINGS, token="callers", organization_id=ORG, test_id=test)  # noqa: E731
    first = start()["test_id"]
    provider.conversation = {"status": "processing", "metadata": {}}
    assert ended(first) == {"settled": False, "reported_seconds": None}
    provider.conversation = {"status": "done", "metadata": {"call_duration_secs": 42, "cost": 7, "transcript": "words"}}
    assert ended(first) == {"settled": True, "reported_seconds": 42}
    assert database.tests[first]["evidence"] == {"call_duration_secs": 42, "cost": 7}

    # Finished, but the length was not reported: it stays open rather than counting as nothing.
    second = start()["test_id"]
    provider.conversation = {"status": "done", "metadata": {}}
    assert ended(second)["settled"] is False
    # A token nobody used is let go only after it can no longer start anything.
    provider.conversation = None
    assert ended(second)["settled"] is False
    database.tests[second]["created_at"] = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    assert ended(second) == {"settled": True, "reported_seconds": None}
    with pytest.raises(voice_tests.VoiceProblem):
        ended(str(uuid4()))


# --- the endpoint ------------------------------------------------------------------------------


def post(body: object) -> tuple[int, dict]:
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    instance = endpoint.handler.__new__(endpoint.handler)
    instance.headers = {"content-length": str(len(raw)), "authorization": "Bearer callers"}
    instance.rfile, instance.wfile = io.BytesIO(raw), io.BytesIO()
    sent: dict = {}
    instance.send_response = lambda status: sent.update(status=status)
    instance.send_header = lambda *a: None
    instance.end_headers = lambda: None
    instance.do_POST()
    return sent["status"], json.loads(instance.wfile.getvalue())


@pytest.fixture
def deployed(monkeypatch):
    monkeypatch.setattr(endpoint, "load_provider_operations_settings", lambda: SETTINGS)
    monkeypatch.setattr(endpoint, "require_caller", lambda headers, **kw: SimpleNamespace(token="callers"))


def test_the_endpoint_runs_named_operations_and_refuses_anything_else(deployed, provider, database) -> None:
    who = {"organization_id": ORG}
    assert post({**who, "operation": "readiness"})[1]["state"] == "ready"
    assert post({**who, "operation": "configuration", "agent_id": AGENT})[1]["platform"] == list(PLATFORM_RULES)
    status, answer = post({**who, "operation": "start_test", "agent_id": AGENT, "draft": 3, "test_id": str(uuid4()), "external_agent_id": "someone-elses"})
    assert status == 200 and answer["token"] == "short-lived"
    assert not any("someone-elses" in path for _, path in provider.asked)
    for bad in ({**who, "operation": "delete"}, {"operation": "readiness"}, {**who, "operation": "start_test", "agent_id": AGENT, "draft": "3", "test_id": str(uuid4())}, [], b"{"):
        assert post(bad)[0] == 400, bad


def test_the_endpoint_says_when_the_deployment_lacks_its_settings(monkeypatch) -> None:
    monkeypatch.setattr(endpoint, "load_provider_operations_settings", lambda: None)
    assert post({"operation": "readiness", "organization_id": ORG}) == (404, {"error": "Voice is not set up on this deployment.", "code": "deployment"})


def test_an_unexpected_failure_says_nothing_about_itself(deployed, monkeypatch, capsys) -> None:
    def broken(*args, **kwargs):
        raise RuntimeError(f"holds {KEY}")

    monkeypatch.setattr(voice_tests, "readiness", broken)
    status, answer = post({"operation": "readiness", "organization_id": ORG})
    assert status == 500 and KEY not in json.dumps(answer) and KEY not in capsys.readouterr().err
