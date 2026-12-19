"""Grok, as one implementation of `AnsweringProvider`.

xAI's API speaks chat completions, so this is `app.providers.openai_dialect` pointed at xAI's
endpoint with GOLD's xAI key -- the same translation a local model uses, recorded against the `xai`
provider so its usage is attributed to the vendor that answered.
"""

from __future__ import annotations

from app.providers.openai_dialect.answering import dialect_provider

API = "https://api.x.ai/v1"


def grok_provider(*, api_key: str, model: str):
    return dialect_provider(base_url=API, model=model, api_key=api_key, name=model, provider_key="xai")
