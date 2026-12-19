"""Grok through xAI: the adapter an assignment resolves to, the key check, and how a call is sent.

Nothing here reaches xAI. The request shape is checked against a stand-in for `httpx`; a live
answer needs a real key added in Administration → AI answering.
"""

from __future__ import annotations

from app.ai.adapters import adapter_for
from app.providers.openai_dialect import answering as dialect_answering
from app.providers.xai import accounts as xai_accounts


class _Response:
    def __init__(self, body: dict, status_code: int = 200) -> None:
        self._body = body
        self.status_code = status_code
        self.text = str(body)

    def json(self) -> dict:
        return self._body


def test_an_xai_assignment_resolves_to_grok_on_xais_endpoint(monkeypatch) -> None:
    sent: list[tuple[str, dict]] = []

    def post(url, **kwargs):
        sent.append((url, kwargs))
        return _Response({"choices": [{"message": {"content": "Hi"}}], "usage": {"prompt_tokens": 3, "completion_tokens": 1}})

    monkeypatch.setattr(dialect_answering.httpx, "post", post)
    factory = adapter_for("xai", "chat_completions")
    assert factory is not None
    provider = factory(api_key="xai-test", model="grok-test")

    turn = provider.next_turn(question="q", tools=(), history=())

    assert turn.text == "Hi"
    # Usage is attributed to the vendor that answered, not to the shared dialect.
    assert provider.provider_key == "xai"
    url, kwargs = sent[0]
    assert url == "https://api.x.ai/v1/chat/completions"
    assert kwargs["headers"]["Authorization"] == "Bearer xai-test"
    assert kwargs["json"]["model"] == "grok-test"
    assert "reasoning_effort" not in kwargs["json"]


def test_the_xai_key_check_lists_models_and_reports_refusals_without_raising(monkeypatch) -> None:
    monkeypatch.setattr(xai_accounts.httpx, "get", lambda *a, **k: _Response({"data": [{"id": "grok-a"}, {"id": "grok-b"}]}))
    assert xai_accounts.verify({"secret": "xai-test"}) == {"ok": True, "error": None, "metadata": {"models_visible": 2}}

    monkeypatch.setattr(xai_accounts.httpx, "get", lambda *a, **k: _Response({"error": "bad key"}, 401))
    refused = xai_accounts.verify({"secret": "wrong"})
    assert refused["ok"] is False and "401" in refused["error"]

    assert xai_accounts.verify({})["ok"] is False


def test_thinking_is_limited_only_when_asked(monkeypatch) -> None:
    bodies: list[dict] = []

    def post(url, **kwargs):
        bodies.append(kwargs["json"])
        return _Response({"choices": [{"message": {"content": "Hi"}}]})

    monkeypatch.setattr(dialect_answering.httpx, "post", post)
    dialect_answering.dialect_provider(base_url="http://local", model="m", api_key=None, name="m", reasoning_effort="none").next_turn(
        question="q", tools=(), history=()
    )
    dialect_answering.dialect_provider(base_url="http://local", model="m", api_key=None, name="m").next_turn(
        question="q", tools=(), history=()
    )

    assert bodies[0]["reasoning_effort"] == "none"
    assert "reasoning_effort" not in bodies[1]


def test_the_environment_default_passes_its_thinking_setting_through(monkeypatch) -> None:
    from app.ai import registry

    monkeypatch.setenv("ASSISTANT_BASE_URL", "http://local/v1")
    monkeypatch.setenv("ASSISTANT_MODEL", "qwen-test")
    monkeypatch.setenv("ASSISTANT_REASONING_EFFORT", "low")
    bodies: list[dict] = []
    monkeypatch.setattr(dialect_answering.httpx, "post", lambda url, **k: (bodies.append(k["json"]), _Response({"choices": [{"message": {"content": "Hi"}}]}))[1])

    provider = registry.answering_provider()
    assert provider is not None
    provider.next_turn(question="q", tools=(), history=())

    assert bodies[0]["reasoning_effort"] == "low"
    assert provider.provider_key == "openai_compatible"
