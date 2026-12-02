# ADR-059 — Explicit provider credential disclosure

**Date:** 2026-12-01
**Status:** Accepted
**Supersedes:** ADR-038's prohibition on plaintext readback by authorized platform operators
**Origin:** Owner correction in the ordered Administration workstream: credentials may be viewed, initially masked.

## Decision

Provider credentials remain encrypted in Vault and private to Platform Administration. An operator with live `platform.providers` authority and membership in the configured GildOps operating organization may explicitly reveal one stored provider-account credential. Ordinary lists, page loads and metadata reads never include the value.

The database disclosure command checks both requirements and records the actor and account in the operating organization's events before returning the value. Events contain no secret. The API forwards the caller's identity and returns disclosure responses with `Cache-Control: no-store`.

The interface initially renders fixed dots without fetching the secret. Reveal fetches it on demand. Hide, Escape, a hidden tab, loss of window focus, a 30-second timeout or leaving the component removes the displayed value. Each subsequent Reveal makes a new authorized request. Masking is presentation, not encryption or an authorization boundary.

Tenant Connections, tenant Secret References and machine signing credentials retain their existing ownership and are not disclosed by this command. Provider resource provisioning may transfer newly generated material between trusted runtimes for storage; it must never reinterpret the parent account as a tenant subaccount.

## Consequences

- Authorized operators can inspect and copy a provider-account credential; once disclosed, hiding cannot recall a copy.
- Credential rotation and ordinary operation continue without revealing stored values.
- Provider response errors remain untrusted and are scrubbed before being returned or persisted.
- Disabled provider accounts may be inspected through Reveal without enabling their use.

## Owners

- `docs/security.md`
- `docs/integrations.md`
