"""Which model this deployment answers with.

**The only module outside an implementation that names a provider**, which is the shape
`app.channels.registry` and `apps/web/lib/adapters/*/registry.ts` already have, for the reason
recorded there: a contract that names a vendor is a contract shaped by one.

`None` when nothing is configured, rather than a throw. A deployment with no model is a complete
deployment -- every screen in the platform works without one -- and what `None` obliges the
caller to do is say so out loud rather than render a box that cannot work.

**Selection is by environment, and the order below is the decision.** A deployment that sets
`ASSISTANT_BASE_URL` is answering with something it runs or chose itself -- a local model, or
anything speaking the same dialect -- and that wins over the hosted default, because the reason
to configure it is usually that rows must not leave the building. Nothing further up knows or
can find out which case it is in.

**Not per tenant.** A business supplying its own endpoint and its own key is a business holding
an account with a vendor, which is a tenant Connection (ADR-016) and is a different feature with a different record
-- a credential to store, a grant to refresh, a failure surface for the day it is revoked. This
is GOLD's own integration, like the other six.
"""

from __future__ import annotations

import os

from app.ai import AnsweringProvider

# The model this deployment answers with when nothing has assigned one -- the legacy env-only
# path `app.ai.runtime` falls back to when no `platform_ai_runtime_assignments` row exists for
# the capability being asked. A runtime assignment overrides this; nothing here reads one.
DEFAULT_ANTHROPIC_MODEL = "claude-opus-5"


def answering_provider() -> AnsweringProvider | None:
    base_url = os.environ.get("ASSISTANT_BASE_URL")
    model = os.environ.get("ASSISTANT_MODEL")
    # **Both or neither, and the default that used to be here was a trap.** It was `llama3.1`,
    # which an Ollama installation resolves to `llama3.1:latest` -- a tag a machine holding
    # `llama3.1:8b` does not have. The deployment would look configured and answer 404 from the
    # model server on every question. A missing value means the feature is off, which is what
    # every other setting in this runtime already means.
    if base_url and model:
        from app.providers.openai_dialect.answering import dialect_provider

        return dialect_provider(
            base_url=base_url,
            model=model,
            # Absent for a model on your own hardware, present for a hosted endpoint that
            # speaks the same dialect. Neither case is special: it is a header or it is not.
            api_key=os.environ.get("ASSISTANT_API_KEY"),
            name=model,
            # How long a thinking model thinks (`none`, `low`, `medium`, `high`); unset leaves the
            # server's own default.
            reasoning_effort=os.environ.get("ASSISTANT_REASONING_EFFORT") or None,
        )

    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if api_key:
        from app.providers.anthropic.answering import anthropic_provider

        return anthropic_provider(api_key=api_key, model=DEFAULT_ANTHROPIC_MODEL)

    return None


def unconfigured_reason() -> str:
    """What to say when there is nobody to ask.

    A sentence for an operator, saying whose problem it is: not this business's, and not fixable
    from inside the application. The same answer `app.channels.registry` gives for a channel this
    deployment cannot send on.
    """
    return "this deployment has no model configured to answer questions"
