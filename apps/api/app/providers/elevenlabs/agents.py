"""Voices, private test agents and conversations at ElevenLabs.

The one module that knows how ElevenLabs spells an agent. It takes the provider-neutral
`VoiceAgentSpec` (`app.ai.voice_agents`) and answers in plain values; nothing above it sees a
payload, and nothing here decides who may ask.
"""

from __future__ import annotations

import hashlib
import json

from app.ai.voice_agents import VoiceAgentSpec
from app.providers.elevenlabs.base import playable, request, segment
from app.providers.providers import MalformedAnswer, UpstreamRefused

_ALL = ("stability", "similarity", "speed")
# The speech models a test can run on, the settings each is documented to take, and the languages it
# speaks (None: every language GildOps offers). A model that is not here is refused, not guessed at.
MODELS: dict[str, dict] = {
    "eleven_flash_v2_5": {"settings": _ALL, "languages": None},
    "eleven_multilingual_v2": {"settings": _ALL, "languages": None},
    "eleven_flash_v2": {"settings": _ALL, "languages": ("en",)},
    "eleven_v4_turbo": {"settings": (), "languages": None},
}
_COLLECTIONS = {"standard": "default", "library": "community", "own": "personal"}
_PAGE = 24


def model_support(model: str) -> dict | None:
    return MODELS.get(model)


# --- Voices ----------------------------------------------------------------------------------


def _private(voice: dict) -> bool:
    """Made in this account rather than published by ElevenLabs or its library.

    One provider account serves every business, so a voice made in it may belong to one of them.
    An unstated owner counts as private unless the voice is one ElevenLabs ships.
    """
    if voice.get("category") == "premade":
        return False
    owner = voice.get("is_owner")
    return owner is True or (owner is None and voice.get("category") in ("cloned", "generated", "professional"))


def _voice(raw: dict) -> dict:
    labels = raw.get("labels") if isinstance(raw.get("labels"), dict) else {}
    languages = [entry.get("language") for entry in raw.get("verified_languages") or [] if isinstance(entry, dict)]
    return {
        "id": raw["voice_id"],
        "name": raw.get("name") or "Unnamed voice",
        "description": raw.get("description") or "",
        "traits": [str(labels[key]) for key in ("gender", "age", "accent", "descriptive") if labels.get(key)],
        "languages": sorted({code for code in languages if isinstance(code, str)}),
        "preview_url": playable(raw.get("preview_url")),
    }


def list_voices(secret: str, *, search: str, collection: str, gender: str, language: str, cursor: str, include_private: bool) -> dict:
    voice_type = _COLLECTIONS.get(collection, "default")
    if collection == "own" and not include_private:
        return {"voices": [], "next_cursor": None}
    params = {
        "page_size": _PAGE,
        "voice_type": voice_type,
        "sort": "name",
        "sort_direction": "asc",
        "include_total_count": "false",
        **({"search": search} if search else {}),
        **({"gender": gender} if gender else {}),
        **({"language": language} if language else {}),
        **({"next_page_token": cursor} if cursor else {}),
    }
    answer = request(secret, "GET", "/v2/voices", params=params)
    if answer is None or not isinstance(answer.get("voices"), list):
        raise MalformedAnswer("ElevenLabs did not answer with voices.")
    voices = [
        _voice(raw)
        for raw in answer["voices"]
        if isinstance(raw, dict) and isinstance(raw.get("voice_id"), str) and (include_private or not _private(raw))
    ]
    token = answer.get("next_page_token")
    return {"voices": voices, "next_cursor": token if answer.get("has_more") and isinstance(token, str) else None}


def get_voice(secret: str, voice_id: str, *, include_private: bool) -> dict | None:
    """The voice, or `None` when it is gone or is not this business's to use: the two look the same."""
    try:
        raw = request(secret, "GET", f"/v1/voices/{segment(voice_id)}")
    except UpstreamRefused as failure:
        # A deleted voice is answered as a bad request naming the voice, not always as a 404.
        if type(failure) is UpstreamRefused and "voice" in str(failure).lower():
            return None
        raise
    if raw is None or not isinstance(raw.get("voice_id"), str) or (_private(raw) and not include_private):
        return None
    return _voice(raw)


# --- Agents ----------------------------------------------------------------------------------


def _system_tool(name: str) -> dict:
    return {"type": "system", "name": name, "description": "", "params": {"system_tool_type": name}}


def payload(spec: VoiceAgentSpec) -> dict:
    """The whole agent, the same bytes for the same spec. It is given no tool that acts on anything."""
    support = MODELS[spec.model]
    built_in = {"end_call": _system_tool("end_call")}
    if spec.additional_languages:
        built_in["language_detection"] = _system_tool("language_detection")
    voice_settings = {
        key: value
        for key, value, setting in (
            ("stability", spec.stability, "stability"),
            ("similarity_boost", spec.similarity, "similarity"),
            ("speed", spec.speed, "speed"),
        )
        if value is not None and setting in support["settings"]
    }
    return {
        "name": f"GildOps test: {spec.name}"[:100],
        "tags": ["gildops-test", spec.reference],
        "conversation_config": {
            "agent": {
                "first_message": spec.greeting,
                "language": spec.language,
                "prompt": {"prompt": spec.prompt, "tool_ids": [], "built_in_tools": built_in},
            },
            "tts": {"voice_id": spec.voice_id, "model_id": spec.model, **voice_settings},
            "conversation": {"max_duration_seconds": spec.max_seconds, "text_only": False},
            "language_presets": {
                code: {"overrides": {"agent": {"first_message": greeting} if greeting else {}}}
                for code, greeting in spec.additional_languages.items()
            },
        },
        "platform_settings": {
            "auth": {"enable_auth": True},
            "privacy": {"record_voice": False, "retention_days": 30},
            "call_limits": {"agent_concurrency_limit": 3, "daily_limit": 200, "bursting_enabled": False},
        },
    }


def configuration_hash(spec: VoiceAgentSpec) -> str:
    return hashlib.sha256(json.dumps(payload(spec), sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def matches(agent: dict, spec: VoiceAgentSpec) -> bool:
    """Whether the provider holds what was asked for, on everything that changes what a test proves."""
    want = payload(spec)
    config = agent.get("conversation_config") or {}
    held, asked = config.get("agent") or {}, want["conversation_config"]["agent"]
    prompt = held.get("prompt") or {}
    tts = config.get("tts") or {}

    def same(left: object, right: object) -> bool:
        if isinstance(right, float) and isinstance(left, (int, float)):
            return abs(left - right) < 0.005
        return left == right

    return (
        (prompt.get("prompt") or "").strip() == asked["prompt"]["prompt"].strip()
        and not prompt.get("tool_ids")
        and (held.get("first_message") or "").strip() == asked["first_message"].strip()
        and held.get("language") == asked["language"]
        and set(config.get("language_presets") or {}) == set(want["conversation_config"]["language_presets"])
        and all(same(tts.get(key), value) for key, value in want["conversation_config"]["tts"].items())
        and (config.get("conversation") or {}).get("max_duration_seconds") == spec.max_seconds
        and ((agent.get("platform_settings") or {}).get("auth") or {}).get("enable_auth") is True
    )


def _identifier(answer: dict | None, field: str) -> str:
    value = (answer or {}).get(field)
    if not isinstance(value, str) or not 1 <= len(value) <= 200:
        raise MalformedAnswer(f"ElevenLabs did not return {field}.")
    return value


def create_agent(secret: str, spec: VoiceAgentSpec) -> str:
    return _identifier(request(secret, "POST", "/v1/convai/agents/create", body=payload(spec), timeout=25.0), "agent_id")


def update_agent(secret: str, agent_id: str, spec: VoiceAgentSpec) -> bool:
    """False when the agent no longer exists there."""
    return request(secret, "PATCH", f"/v1/convai/agents/{segment(agent_id)}", body=payload(spec), timeout=25.0) is not None


def get_agent(secret: str, agent_id: str) -> dict | None:
    return request(secret, "GET", f"/v1/convai/agents/{segment(agent_id)}")


def find_agent(secret: str, reference: str) -> str | None:
    """The agent an earlier, unanswered creation left behind, found by the reference it was tagged with."""
    answer = request(secret, "GET", "/v1/convai/agents", params={"tags": reference, "page_size": 10})
    if answer is None or not isinstance(answer.get("agents"), list):
        raise MalformedAnswer("ElevenLabs did not answer with agents.")
    found = [agent for agent in answer["agents"] if isinstance(agent, dict) and reference in (agent.get("tags") or [])]
    return _identifier(found[0], "agent_id") if found else None


# --- Conversations --------------------------------------------------------------------------


def create_session(secret: str, agent_id: str, *, version_id: str | None) -> dict:
    """A short-lived token for one conversation with one version of one agent."""
    answer = request(
        secret,
        "GET",
        "/v1/convai/conversation/token",
        params={"agent_id": agent_id, **({"version_id": version_id} if version_id else {})},
    )
    token = (answer or {}).get("token")
    if not isinstance(token, str) or not token:
        raise MalformedAnswer("ElevenLabs did not return a conversation token.")
    return {"token": token, "conversation_id": _identifier(answer, "conversation_id")}


def conversation(secret: str, conversation_id: str) -> dict | None:
    """What was reported about one conversation, without its words. `None`: it never took place."""
    answer = request(secret, "GET", f"/v1/convai/conversations/{segment(conversation_id)}")
    if answer is None:
        return None
    metadata = answer.get("metadata") if isinstance(answer.get("metadata"), dict) else {}
    seconds = metadata.get("call_duration_secs")
    return {
        "status": str(answer.get("status") or "unknown"),
        "seconds": seconds if type(seconds) is int and seconds >= 0 else None,
        "evidence": {key: metadata[key] for key in ("call_duration_secs", "cost", "cost_fiat") if isinstance(metadata.get(key), (int, float))},
    }
