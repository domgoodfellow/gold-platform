"""What this deployment is configured with.

Nothing here has a default that would let the service run half-configured. A missing value
means the feature is off, and the handler says so rather than guessing.
"""

from __future__ import annotations

import os
from dataclasses import dataclass


def _publishable_key() -> str | None:
    """The low-privilege PostgREST `apikey`, under its current and its legacy name.

    `SUPABASE_PUBLISHABLE_KEY` is the target name (matches `apps/web`'s
    `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`). `SUPABASE_ANON_KEY` is read only as a **temporary**
    fallback for a deployment not yet migrated — never the other way round, so a deployment that
    sets both is already on the target name. Neither key is privileged; the safety property this
    project depends on is that this is never a service-role/secret key, not which of
    these two names it arrives under.
    """
    return os.environ.get("SUPABASE_PUBLISHABLE_KEY") or os.environ.get("SUPABASE_ANON_KEY")


@dataclass(frozen=True)
class Settings:
    """Everything the Stripe handler needs, or nothing.

    Read once at import. A partially configured deployment is treated as unconfigured: with a
    secret but no signing secret, the only thing this service could do is trust an unverified
    payload, which is worse than being switched off.
    """

    supabase_url: str
    supabase_publishable_key: str
    supabase_jwt_secret: str
    stripe_signing_secret: str


def load_settings() -> Settings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        # NOT the service-role key, and the distinction is the whole of the authoritative-webhook rule. This signs a
        # short-lived token for the `payment_webhook` Postgres role, which holds no grant on
        # any table and exactly one execute. A service-role key would discard RLS entirely.
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
        "stripe_signing_secret": os.environ.get("STRIPE_WEBHOOK_SECRET"),
    }

    if not all(values.values()):
        return None

    return Settings(**values)  # type: ignore[arg-type]


@dataclass(frozen=True)
class PlatformBillingSettings:
    """What hearing from GOLD's own billing account about a subscription needs.

    **A separate dataclass from `Settings` above, deliberately, even though both mint a token for
    a narrow machine role and read a signing secret.** The vendor may be the same; the account and
    the money direction are not (ADR-014 — GOLD Plans & Billing is the
    opposite plane from Financial Operations). Folding the two together would make one
    destination's signing secret readable by the other's handler, and a leaked
    `STRIPE_PLATFORM_BILLING_WEBHOOK_SECRET` would then also authenticate as `payment_webhook`.
    """

    supabase_url: str
    supabase_publishable_key: str
    supabase_jwt_secret: str
    signing_secret: str


def load_platform_billing_settings() -> PlatformBillingSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        # Signs a 60-second token for `platform_billing_webhook`, which holds no grant on any
        # table and exactly two executes. Not the service-role key, which the no-service-role rule refuses.
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
        "signing_secret": os.environ.get("STRIPE_PLATFORM_BILLING_WEBHOOK_SECRET"),
    }

    if not all(values.values()):
        return None

    return PlatformBillingSettings(**values)  # type: ignore[arg-type]


@dataclass(frozen=True)
class PlatformBillingProvisioningSettings:
    """What creating an organization's customer on GOLD's own billing account needs.

    **Separate from the webhook's settings because it holds a different authority.** The webhook
    only hears from the processor; this asks it, with GOLD's own secret key, and is the only
    runtime allowed to tell the database which processor customer an organization owns. It signs a
    60-second token for `platform_billing_provisioner`, a machine role with one execute grant.
    The environment is read from the key itself, the same rule `apps/web` applies, so a request can
    never choose it.
    """

    supabase_url: str
    supabase_publishable_key: str
    supabase_jwt_secret: str
    stripe_secret_key: str

    @property
    def environment(self) -> str:
        # Anything that is not unmistakably a live key is treated as sandbox: confusing the two
        # should never charge for real.
        return "live" if self.stripe_secret_key.startswith("sk_live_") else "sandbox"


def load_platform_billing_provisioning_settings() -> PlatformBillingProvisioningSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
        # GOLD's own processor account, the same secret `apps/web` bills with. Never a tenant's.
        "stripe_secret_key": os.environ.get("STRIPE_SECRET_KEY"),
    }

    if not all(values.values()):
        return None

    return PlatformBillingProvisioningSettings(**values)  # type: ignore[arg-type]


@dataclass(frozen=True)
class ProviderOperationsSettings:
    """What acting on a GOLD-owned provider account needs.

    **Separate from every other settings group, because the credential it reaches is the most
    sensitive one in this repository.** It signs a 60-second token for `provider_operator`, a
    machine role holding no table grant and a small, narrow set of executes -- one of which
    returns a decrypted credential and one of which resolves which account answers an AI
    capability (`app.ai.runtime`). No human's session can call any of them; only this runtime
    can, and only after proving the caller is platform staff.
    """

    supabase_url: str
    supabase_publishable_key: str
    supabase_jwt_secret: str


def load_provider_operations_settings() -> ProviderOperationsSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
    }

    if not all(values.values()):
        return None

    return ProviderOperationsSettings(**values)  # type: ignore[arg-type]


@dataclass(frozen=True)
class ExchangeRateSettings:
    """What recording a published exchange rate needs.

    Its own group because it signs a token for its own machine role, `exchange_rate_importer`,
    which holds two executes and no table grant: read the latest Bank of Canada rate recorded
    for a pair, and record one this runtime has just fetched from the Bank.
    """

    supabase_url: str
    supabase_publishable_key: str
    supabase_jwt_secret: str


def load_exchange_rate_settings() -> ExchangeRateSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
    }

    if not all(values.values()):
        return None

    return ExchangeRateSettings(**values)  # type: ignore[arg-type]


@dataclass(frozen=True)
class IntegrationSettings:
    """What acting on a tenant's own OAuth connection needs.

    **Separate from every other settings group, because it reaches a credential that is not
    GOLD's.** It signs a 60-second token for `integration_operator`, a machine role holding no
    table grant and exactly five executes -- one of which returns a decrypted tenant credential.
    `state_secret` signs the short-lived `state` that binds a provider redirect to the person and
    business that began it; `redirect_uri` is the one address every provider is registered with.
    A connector's own client id and secret are read by `app.connectors`, the only place a
    vendor is named.
    """

    supabase_url: str
    supabase_publishable_key: str
    supabase_jwt_secret: str
    state_secret: str
    redirect_uri: str
    # Whether a business may point GildOps at an MCP server address of its own choosing. Off unless the
    # deployment says outbound traffic from this runtime is filtered by the network itself: the address
    # check in `app.connectors.mcp` is one line of defence, not the whole of one.
    mcp_custom_endpoints: bool = False


def load_integration_settings() -> IntegrationSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
        "state_secret": os.environ.get("GOLD_OAUTH_STATE_SECRET"),
        "redirect_uri": os.environ.get("GOLD_OAUTH_REDIRECT_URI"),
    }

    if not all(values.values()):
        return None

    return IntegrationSettings(
        **values,  # type: ignore[arg-type]
        mcp_custom_endpoints=os.environ.get("GILDOPS_MCP_CUSTOM_ENDPOINTS") == "enabled-behind-egress-controls",
    )


@dataclass(frozen=True)
class RunnerSettings:
    """What the automation tick needs.

    **Separate from `Settings` above, because the two features are separately configurable.**
    A deployment that takes cards and runs no automations, or the other way round, is an
    ordinary deployment — and folding them into one dataclass would mean either switch turning
    the other off.

    The mail and message providers are deliberately absent: `app.channels.registry` reads its own
    environment per channel, so a deployment can send email and not text messages without either
    being half-configured.
    """

    supabase_url: str
    supabase_publishable_key: str
    supabase_jwt_secret: str
    # What Vercel's scheduler presents. Without it the tick is reachable by anybody who knows
    # the path, which is a stranger able to make this platform send a business's messages.
    cron_secret: str


@dataclass(frozen=True)
class AssistantSettings:
    """What answering a question needs, and it is deliberately the shortest of the three.

    **No JWT secret.** The other two dataclasses hold one because they mint a token for a
    machine role; this feature forwards the operator's own and has nothing to sign. A
    deployment that can answer questions therefore holds strictly less than one that can send a
    message, which is the right way round.

    **No model key either.** `app.ai.registry` reads its own environment per provider, exactly as
    `app.channels.registry` does per channel -- so a deployment answering with a local model
    holds no vendor key at all, and nothing here has to be told which case it is in.
    """

    supabase_url: str
    supabase_publishable_key: str


def load_assistant_settings() -> AssistantSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
    }

    if not all(values.values()):
        return None

    return AssistantSettings(**values)  # type: ignore[arg-type]


def load_runner_settings() -> RunnerSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        # Signs a 60-second token for `automation_runner`, which holds no grant on any table and
        # three executes. Not the service-role key, which the no-service-role rule refuses.
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
        "cron_secret": os.environ.get("CRON_SECRET"),
    }

    if not all(values.values()):
        return None

    return RunnerSettings(**values)  # type: ignore[arg-type]


@dataclass(frozen=True)
class DomainSettings:
    """What a domain command needs, and it is the same two fields as `AssistantSettings`.

    **A separate name rather than reusing that one.** `apps/api/app/domains/**` is a fourth
    feature by the same reasoning `RunnerSettings` gives for the second and third: a deployment
    answering questions and a deployment accepting CRM/Voice writes are separately switchable,
    even though today they read the same two environment variables. Naming this after the
    assistant feature would tie a change to that feature to something it has nothing to do with.

    **No JWT secret, for the same reason `AssistantSettings` has none.** A domain command forwards
    the operator's own token rather than minting one for a machine role.
    """

    supabase_url: str
    supabase_publishable_key: str


def load_domain_settings() -> DomainSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
    }

    if not all(values.values()):
        return None

    return DomainSettings(**values)  # type: ignore[arg-type]


@dataclass(frozen=True)
class VoiceSettings:
    """What hearing from the carrier needs.

    **A fourth dataclass rather than a field on one of the others**, for the reason the second
    and third exist: a deployment that runs a floor and takes no cards, or takes cards and has
    no telephone, is an ordinary deployment. Folding them together would mean either switch
    turning the other off.

    **No carrier secret is here.** Each business's calling account signs its own reports with its
    own secret, which lives in Vault beside that account and is read per request by the
    `voice_webhook` role (`app.services.communications.carrier_callbacks`). A deployment-wide
    token could only ever verify one account, and a business's calls happen in its own.
    """

    supabase_url: str
    supabase_publishable_key: str
    # Signs a 60-second token for `voice_webhook`, which holds no grant on any table and a
    # handful of executes. Not the service-role key, which the no-service-role rule refuses.
    supabase_jwt_secret: str


def load_voice_settings() -> VoiceSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
    }

    if not all(values.values()):
        return None

    return VoiceSettings(**values)  # type: ignore[arg-type]


@dataclass(frozen=True)
class InvitationEmailWebhookSettings:
    """What hearing from Resend about an invitation email needs.

    A fifth webhook dataclass, the same reasoning every one before it gives: a deployment that
    sends invitations and never configured delivery callbacks is an ordinary deployment, not a
    half-broken one. `signing_secret` is Resend's own Svix signing secret for this one webhook
    destination -- never `SUPABASE_JWT_SECRET`, which signs the token for `invitation_email_webhook`
    after the signature below has already been checked, not instead of checking it.
    """

    supabase_url: str
    supabase_publishable_key: str
    # Signs a 60-second token for `invitation_email_webhook`, which holds no grant on any table
    # and one execute. Not the service-role key, which the no-service-role rule refuses.
    supabase_jwt_secret: str
    # Resend signs every callback with this (a Svix webhook secret, `whsec_...`). Without it the
    # endpoint below would accept anything, which is a stranger writing delivery state for a
    # business's invitations.
    signing_secret: str


def load_invitation_email_webhook_settings() -> InvitationEmailWebhookSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
        "signing_secret": os.environ.get("RESEND_WEBHOOK_SECRET"),
    }

    if not all(values.values()):
        return None

    return InvitationEmailWebhookSettings(**values)  # type: ignore[arg-type]


@dataclass(frozen=True)
class TenantEmailWebhookSettings:
    """What hearing from the email provider about a *business's* email needs.

    **Its own settings group, its own signing secret, its own destination at the provider.** The
    invitation callbacks (`InvitationEmailWebhookSettings`) are GildOps' own mail; this is a tenant's
    mail to its customers, and a secret that leaked from one must never be able to write the other's
    state -- the separation `PlatformBillingSettings` already draws between two money directions.
    It signs a short-lived token for `tenant_email_webhook`, a role holding no table grant, and the
    same provider-account door `ProviderOperationsSettings` uses is how the runtime learns the
    credential it needs to read a received message's body.
    """

    supabase_url: str
    supabase_publishable_key: str
    supabase_jwt_secret: str
    # The provider's own signing secret for this one webhook destination (a Svix `whsec_...`).
    signing_secret: str


def load_tenant_email_webhook_settings() -> TenantEmailWebhookSettings | None:
    values = {
        "supabase_url": os.environ.get("SUPABASE_URL"),
        "supabase_publishable_key": _publishable_key(),
        "supabase_jwt_secret": os.environ.get("SUPABASE_JWT_SECRET"),
        "signing_secret": os.environ.get("TENANT_EMAIL_WEBHOOK_SECRET"),
    }

    if not all(values.values()):
        return None

    return TenantEmailWebhookSettings(**values)  # type: ignore[arg-type]



def environment_warnings() -> list[str]:
    """Partial configuration this deployment's own graceful-degradation rules cannot see.

    Every `load_*` function above already treats *any* missing value in its group as the whole
    feature being off — that is correct and not what this checks. What none of them can
    catch is `app.ai.registry.answering_provider()`, which chooses between two *separate*
    providers rather than one group: `ASSISTANT_BASE_URL` set without `ASSISTANT_MODEL` (or the
    other way round) does not disable anything, it silently falls through to whichever provider
    is checked next — a deployment that believes it configured a self-hosted model but is quietly
    answering with the hosted default, or vice versa. That is worth a warning nothing today prints.

    Advisory only: nothing here raises, and callers choose what to do with the list. Consistent
    with dev.py's own reasoning that a deployment with unset settings should still start.
    """
    warnings: list[str] = []

    base_url = os.environ.get("ASSISTANT_BASE_URL")
    model = os.environ.get("ASSISTANT_MODEL")
    if bool(base_url) != bool(model):
        set_name, missing_name = ("ASSISTANT_BASE_URL", "ASSISTANT_MODEL") if base_url else ("ASSISTANT_MODEL", "ASSISTANT_BASE_URL")
        warnings.append(
            f"{set_name} is set but {missing_name} is not — both are required together, so "
            "answering is falling back to ANTHROPIC_API_KEY (or is unconfigured) rather than "
            "using the endpoint this deployment thinks it pointed at."
        )

    return warnings
