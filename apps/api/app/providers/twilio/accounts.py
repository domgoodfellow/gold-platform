"""Acting on GOLD's own Twilio parent account, and the subaccounts beneath it.

**The outbound half of provider operations, and the only half that names the vendor.** Everything
above this module asks to *verify an account*, *list its subaccounts* or *create one*; how Twilio
spells that is here. No SDK, for the reason `voice.py` gives: each step is one HTTPS call.

**Two ways to authenticate, chosen by the account's `credential_kind`.** An API key (`api_key`)
signs with its own SID and secret and is the preferred mechanism -- it can be revoked without
touching the account. The account's auth token (`auth_token`) remains supported because it is
what a deployment already holds. Which of the two an account uses is data, not a branch in the
schema.

**A failure is Twilio's own words.** A rewritten message is the one thing that makes a failing
integration unreadable, and Twilio's error bodies carry no credential.

**A subaccount's signing secret is its own Auth Token, and only the parent's Auth Token can read
it.** Twilio signs a subaccount's webhooks with that subaccount's primary Auth Token. The Accounts
resource discloses `auth_token` to a request authenticated with the parent's Auth Token; a
request authenticated with an API key gets the account without it (seen in production: a
subaccount created through a Main API key came back with no `auth_token`). So creating a
subaccount and acquiring its secret are two facts, reported separately: `create_subaccount`
returns the identifier even when the secret is withheld, so the caller can record what now exists
before anything else can fail. `verify` reports whether this credential can read secrets at all,
so provisioning can refuse before it creates something it cannot finish.
"""

from __future__ import annotations

import re

import httpx

from app.providers.providers import UpstreamRefused, UpstreamUnavailable


def subaccount_name(organization_id: str) -> str:
    """The stable carrier name also used by telephony provisioning's adapter contract."""
    return f"gold-org-{organization_id}"

API = "https://api.twilio.com/2010-04-01"
_PAGE_SIZE = 1000
_MAX_PAGES = 5


def _auth(credential: dict) -> tuple[str, str]:
    kind = credential.get("credential_kind")
    secret = credential.get("secret")
    if not secret:
        raise UpstreamRefused("This account has no credential stored.")
    if kind == "api_key":
        identifier = credential.get("credential_identifier")
        if not identifier:
            raise UpstreamRefused("This account's API key identifier is missing.")
        return identifier, secret
    if kind == "auth_token":
        return credential["external_account_id"], secret
    raise UpstreamRefused(f"Unsupported credential kind: {kind}")


def _refusal(response: httpx.Response) -> UpstreamRefused:
    # A rate limit or Twilio's own failure says nothing about the request: the carrier was unavailable.
    kind = UpstreamUnavailable if response.status_code == 429 or response.status_code >= 500 else UpstreamRefused
    return kind(f"Twilio refused the request ({response.status_code}): {response.text[:300]}")


def _parse(response: httpx.Response) -> dict:
    if response.status_code >= 400:
        raise _refusal(response)
    return response.json()


def _get(credential: dict, path: str, params: dict | None = None) -> dict:
    try:
        return _parse(httpx.get(f"{API}{path}", auth=_auth(credential), params=params, timeout=15.0))
    except httpx.HTTPError as failure:
        raise UpstreamUnavailable(f"Twilio could not be reached: {type(failure).__name__}") from failure


def _delete(credential: dict, path: str) -> int:
    """The status Twilio answered a delete with; 404 is returned, not raised, so a repeat is safe."""
    try:
        response = httpx.delete(f"{API}{path}", auth=_auth(credential), timeout=15.0)
    except httpx.HTTPError as failure:
        raise UpstreamUnavailable(f"Twilio could not be reached: {type(failure).__name__}") from failure
    if response.status_code >= 400 and response.status_code != 404:
        raise _refusal(response)
    return response.status_code


def account_row(row: dict) -> dict:
    """A subaccount as GildOps reads it: identity, state and dates. Never its Auth Token."""
    return {
        "sid": row.get("sid"),
        "friendly_name": row.get("friendly_name"),
        "status": row.get("status"),
        "date_created": row.get("date_created"),
        "date_updated": row.get("date_updated"),
    }


def _secret_of(body: dict) -> str | None:
    """The account's Auth Token when Twilio disclosed it to this credential, otherwise `None`."""
    token = body.get("auth_token")
    return token if isinstance(token, str) and token.strip() else None


WITHHELD = (
    "Twilio withholds subaccount Auth Tokens from this credential. Store the parent account's Auth "
    "Token on this provider account, verify it, then retry."
)


def _post(credential: dict, path: str, form: dict[str, str]) -> dict:
    try:
        return _parse(httpx.post(f"{API}{path}", auth=_auth(credential), data=form, timeout=15.0))
    except httpx.HTTPError as failure:
        raise UpstreamUnavailable(f"Twilio could not be reached: {type(failure).__name__}") from failure


def verify(credential: dict) -> dict:
    """Does this credential work, and is the account a parent that may own subaccounts.

    Returns `{"ok": bool, "error": str | None, "metadata": {...}}` rather than raising: a
    credential that does not work is an answer, and the caller records it. `unavailable` marks a
    failure that is no answer at all (Twilio unreachable, rate-limited or failing itself).
    """
    account = credential["external_account_id"]
    try:
        body = _get(credential, f"/Accounts/{account}.json")
    except UpstreamRefused as failure:
        return {"ok": False, "error": str(failure), "metadata": {},
                **({"unavailable": True} if isinstance(failure, UpstreamUnavailable) else {})}

    if body.get("status") != "active":
        return {"ok": False, "error": f"The account's status is {body.get('status')!r}, not active.", "metadata": {}}

    # A subaccount names its parent in `owner_account_sid`; a parent names itself.
    owner = body.get("owner_account_sid")
    if owner and owner != account:
        return {
            "ok": False,
            "error": "This is a subaccount. Provisioning needs a parent account.",
            "metadata": {},
        }

    return {
        "ok": True,
        "error": None,
        "metadata": {
            "friendly_name": body.get("friendly_name"),
            "type": body.get("type"),
            "status": body.get("status"),
            # Whether this credential is shown Auth Tokens at all -- the fact provisioning needs to
            # obtain a new calling account's signing secret. Only the answer, never the token.
            "signing_secrets_readable": _secret_of(body) is not None,
        },
    }


def list_subaccounts(credential: dict) -> list[dict]:
    """Every subaccount beneath the parent, as `{sid, friendly_name, status}` and nothing more."""
    parent = credential["external_account_id"]
    found: list[dict] = []
    path = "/Accounts.json"
    params: dict | None = {"PageSize": str(_PAGE_SIZE)}

    for _ in range(_MAX_PAGES):
        body = _get(credential, path, params)
        for row in body.get("accounts", []):
            if row.get("sid") and row["sid"] != parent:
                found.append(account_row(row))
        next_uri = body.get("next_page_uri")
        if not next_uri:
            return found
        # `next_page_uri` is rooted at `/2010-04-01` and already carries its own query.
        path = next_uri.removeprefix("/2010-04-01")
        params = None

    # Say so rather than pretend a truncated list is complete: a "missing" finding built on it
    # would be wrong.
    raise UpstreamRefused("More subaccounts exist than one reconciliation reads.")


def find_subaccounts(credential: dict, *, friendly_name: str) -> list[dict]:
    """Every subaccount of this parent with exactly this name, closed ones left out.

    How a retry finds a subaccount an earlier attempt created but never recorded: GildOps names
    each one after its organization, so the name is the only link that survives a lost answer.
    Ownership is checked here rather than trusted: only rows the parent owns are returned.
    """
    parent = credential["external_account_id"]
    body = _get(credential, "/Accounts.json", {"FriendlyName": friendly_name, "PageSize": "50"})
    found = []
    for row in body.get("accounts", []):
        sid = row.get("sid")
        if not isinstance(sid, str) or sid == parent:
            continue
        if row.get("owner_account_sid") != parent or row.get("friendly_name") != friendly_name:
            continue
        if row.get("status") == "closed":
            continue
        found.append({"sid": sid, "friendly_name": row.get("friendly_name"), "status": row.get("status")})
    return found


def create_subaccount(credential: dict, *, friendly_name: str) -> dict:
    """Create one subaccount. Its identifier always comes back; its signing secret only if disclosed.

    Never raises because the secret was withheld: by then the subaccount exists at Twilio, and an
    error here would lose the only record of it.
    """
    body = _post(credential, "/Accounts.json", {"FriendlyName": friendly_name})
    if not isinstance(body.get("sid"), str):
        raise UpstreamRefused("Twilio created a subaccount with no identifier.")
    return {"sid": body["sid"], "signing_secret": _secret_of(body)}


def subaccount_signing_secret(credential: dict, *, subaccount_sid: str) -> dict:
    """The signing secret of a subaccount that already exists beneath this parent.

    For a subaccount whose secret was withheld at creation, or whose storing failed part-way. A
    subaccount that is not this parent's is refused, whatever the carrier would answer.
    """
    body = _owned_subaccount(credential, subaccount_sid)
    secret = _secret_of(body)
    if secret is None:
        raise UpstreamRefused(WITHHELD)
    return {"signing_secret": secret}


def create_api_key(credential: dict, *, subaccount_sid: str, friendly_name: str) -> dict:
    _owned_subaccount(credential, subaccount_sid)
    body = _post(credential, f"/Accounts/{subaccount_sid}/Keys.json", {"FriendlyName": friendly_name})
    if not isinstance(body.get("sid"), str) or not isinstance(body.get("secret"), str):
        raise UpstreamRefused("Twilio created an API key with no identifier or secret.")
    return {"sid": body["sid"], "secret": body["secret"]}


def create_twiml_app(credential: dict, *, subaccount_sid: str, friendly_name: str, voice_url: str) -> dict:
    _owned_subaccount(credential, subaccount_sid)
    body = _post(
        credential,
        f"/Accounts/{subaccount_sid}/Applications.json",
        {"FriendlyName": friendly_name, "VoiceUrl": voice_url, "VoiceMethod": "POST"},
    )
    if not isinstance(body.get("sid"), str):
        raise UpstreamRefused("Twilio created an application with no identifier.")
    return {"sid": body["sid"]}


def _owned_subaccount(credential: dict, sid: object) -> dict:
    if not isinstance(sid, str) or not re.fullmatch(r"AC[0-9a-fA-F]{32}", sid):
        raise UpstreamRefused("That is not a subaccount identifier.")
    parent = credential["external_account_id"]
    if isinstance(parent, str) and sid.casefold() == parent.casefold():
        raise UpstreamRefused("The parent account is not managed as a subaccount.")
    body = _get(credential, f"/Accounts/{sid}.json")
    if body.get("owner_account_sid") != parent:
        raise UpstreamRefused("That subaccount does not belong to this account.")
    return body


# The operations a caller may ask for, by name. Anything else is refused before it is dispatched.
OPERATIONS = {
    "verify": lambda credential, args: verify(credential),
    "list_subaccounts": lambda credential, args: {"subaccounts": list_subaccounts(credential)},
    "find_subaccounts": lambda credential, args: {
        "subaccounts": find_subaccounts(credential, friendly_name=args["friendly_name"])
    },
    "create_subaccount": lambda credential, args: create_subaccount(credential, friendly_name=args["friendly_name"]),
    "subaccount_signing_secret": lambda credential, args: subaccount_signing_secret(
        credential, subaccount_sid=args["subaccount_sid"]
    ),
    "create_api_key": lambda credential, args: create_api_key(
        credential, subaccount_sid=args["subaccount_sid"], friendly_name=args["friendly_name"]
    ),
    "create_twiml_app": lambda credential, args: create_twiml_app(
        credential,
        subaccount_sid=args["subaccount_sid"],
        friendly_name=args["friendly_name"],
        voice_url=args["voice_url"],
    ),
}
