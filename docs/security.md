# GildOps Security & Identity

## Organization expenses

The Expenses feature of Gild Finance requires active organization membership, usable Billing availability and canonical feature entitlement/activation. `financial_record.read` authorizes records, categories, complete classification totals and history; `financial_record.manage` additionally authorizes recording, correction/reversal/reclassification and category management, and requires read access. Only roles holding every previous permission receive these permissions during migration. Platform staff and operator cost permissions grant neither. The route and server actions enforce these gates before protected work; database RLS and every RPC independently enforce them. Authenticated callers receive SELECT only on expense tables, with no direct writes. Posted facts reject updates/deletion. A correction locks its source, permits one reversal, and atomically records its replacement. Same-tenant category/organization-wide Library document/expense references and attributed actor/time are enforced in PostgreSQL. Agent-private attachments cannot be referenced by shared expense records. External receipt references are text provenance, never authority to copy Work, provider or estimated costs. Attributing an expense to a record (ADR-071) and removing that link need `financial_record.manage`, and the target's own read permission in the same business: `customer.read` for a contact, `marketing.read` or `marketing.manage` for a campaign, membership for a Work item or Work type. Managing expenses grants no right to read contacts or campaigns. Attributions are readable with `financial_record.read`; a linked record's name and destination are read through that record's own row security, so a viewer who cannot read it sees only its kind. Targets are same-organization foreign keys; there is no generic reference.

## Purpose

Native `calendar_events` are shared within their Organization (ADR-065). `calendar.read` permits reading them. `calendar.event.create` permits creating an event and changing or cancelling one's own events and events assigned to oneself. `calendar.event.manage` permits changing or cancelling anyone's. `calendar.event.assign` permits assigning an event to someone else or removing that assignment. `calendar.configure` together with `integration.manage` permits choosing a connected calendar's synchronization mode. Signed-in users cannot write the table directly; every change goes through the calendar commands, which check these permissions in the event's own business and record the person and the acting principal (person or assistant). Platform staff authority does not substitute for them. Events from Google are written only by the `integration_operator` machine role, under the resource's synchronization lease, and carry no creator. Database constraints enforce a positive interval and consistent attribution. RLS enforces the tenant boundary. These rights do not grant permission to edit projected CRM Follow-ups or scheduled Work, which retain their own authorization.

### Organization Activity

Organization Activity (ADR-053) uses the caller session, verifies organization membership, filters event families by actual source access and validates each referenced record under RLS before formatting payloads or returning destinations. Contact names require `customer.read`; task history follows feature availability; financial snapshots require Finance availability and `report.read`. Unsupported/private service, Agent and notification event families are withheld from the global utility. This grants no new database access or source permission. Existing native Calendar events remain organization-shared; there is no private native-event flag whose meaning could be bypassed by aggregation.

### Imported connector execution boundary

Imported connector packages execute only whitelisted read/search operations. The Node worker accepts timestamped HMAC requests from the Python command layer; public callers cannot supply a usable credential or choose an arbitrary module. Normal requests reference an expiring single-use database job. Claiming rechecks connection state, tenant membership, permissions or assistant/automation grants before retrieving Vault credentials. Verification requests carry a candidate API key only after caller membership and `integration.manage` have been checked. Raw upstream diagnostics are not returned.

Synchronization configuration is tenant and workspace permission checked. Machine functions claim short leases and compare the lease on commit, refusing inactive connections and concurrent configuration changes. Tenant sessions cannot write synchronized records or read cursor/lease columns. Graph source cursors are constrained to HTTPS, the Microsoft Graph host and the selected source path. Results are bounded and known credential strings are redacted before returning them. Imported triggers and writes are disabled.

This document defines the **canonical security, identity, authorization, tenant-isolation and trust-boundary rules for GildOps**.

It answers:

- Who or what is acting?
- How is identity proven?
- Which scope is the actor operating in?
- What may the actor do?
- What may the Organization use?
- What data may be read or changed?
- Which trust boundaries require validation or verification?
- How are secrets and machine credentials handled?
- How do public users, providers, AI and automation interact with protected state?

This document defines current security requirements.

Product ownership belongs in `docs/product.md`.

Domain terminology belongs in `docs/domain-model.md`.

System boundaries belong in `docs/architecture.md`.

Deployment-specific secret placement and hosted-provider setup belong in `docs/deployment.md`.

Public websites, portal/proposal session architecture and hostname behavior belong in `docs/public-web.md`.

Security history belongs in `docs/decisions/`.

---

## Security objective

Customer service email requires mailbox confirmation and purpose-specific consent independently
of CRM identity and Portal bearer access. Confirmation codes are random, hashed for comparison,
session/customer bound, single-use, expire after 20 minutes and allow five guesses. Requests are
limited to one per minute and five per customer/hour. Restrictive message/detail read policies
hide confirmation bodies from tenant operators and Portal sessions; private challenge/job tables
have no human grants. Only a leased notification worker receives server-authored content.

Recipient operations derive organization/customer from live PortalContext; web actions also check
the request hostname. A different Portal session must confirm the mailbox again before modifying
preferences. Withdrawal records its actor and time, cancels queued notices and blocks pre-send
authorization of leased notices. Already accepted sends cannot be recalled. Concurrent withdrawal
after final send authorization may race an in-flight provider request; delivery history is retained.

Notification worker identity has no table grants and only claim, pre-send authorization and fenced
finish RPCs. Sender choice requires customer.update plus message.send; all sender/recipient/target
relationships carry organization scope. Canonical email suppression applies across sender identities
within the selling organization. Bounce, complaint and provider suppression observations block that
address; a generic synchronous API refusal does not. None of these observations becomes consent.
Provider callbacks continue to require the existing signed tenant-email webhook; clients cannot
write provider observations. No customer notification uses the platform invitation sender/key fallback.

Every meaningful operation must be performed:

```text
by a known or deliberately narrow actor
within an explicit scope
against an authorized resource
through a controlled trust boundary
with evidence appropriate to the risk
```

Security is not a UI feature.

Security is a property of the entire system.

---

## Core security principles

### Managed-service boundaries

Selling-Organization Membership admits relationship and engagement history, not the receiving tenant's private content. Commercial management uses `customer.update`. Linking an existing tenant additionally requires live `platform.organizations` authority and independently granted receiving-tenant `organization.manage`. The signed action is tenant-manager approval; its agreement note is audit context, not authorization. Platform staff with no receiving-tenant management authority cannot forge consent through a note or a tenant UUID. Platform staff without selling-Organization management authority cannot link on that Organization's behalf. `existing_client_tenant_options` repeats those checks and lists only eligible tenants. Ending/relinking never grants or revokes Membership or cancels a subscription.

`client_tenant_summaries` exposes only already-linked tenant identity and Setup/Live state to selling-Organization members. Operational artifact selectors and summaries separately require target Membership, `organization.manage` for Studio/AI manager summaries, and canonical Automations module access for rule summaries. Platform staff is not an alternative to Membership at this boundary. Reference attachment rechecks ownership, permission, active relationship and non-terminal engagement inside the database transaction. The API uses the caller's authenticated database client; no service-role reader or generic cross-tenant data API is introduced.

Restricted references expose no tenant artifact names/content/status. Relationship ending immediately disables managed-service status projections and new artifact attachment while retaining references. Portal, proposal-session and public identities do not change. The browser never asserts ownership: typed foreign keys and RPC authorization refuse forged Customer, relationship, Opportunity and artifact identifiers independently.

### 1. Identity, membership, authorization and entitlement are different

The following questions are independent:

```text
Who is this actor?
Which organizations are they related to?
What may they do?
What may this organization use commercially?
```

Do not collapse them.

Authentication does not imply organization access.

Organization membership does not imply every permission.

Permission does not create commercial entitlement.

Commercial entitlement does not grant every person permission.

---

### 2. The browser is not trusted

The browser may:

- display permission state;
- hide unavailable actions;
- validate input for usability;
- preserve UI state.

It is not the authoritative enforcement boundary.

Every sensitive read and write must be refused independently by the trusted server/database boundary.

---

### 3. Tenant isolation is structural

Tenant isolation applies to:

- table reads;
- mutations;
- RPCs;
- files;
- provider resources;
- integrations;
- background jobs;
- AI context;
- exports;
- reports;
- caches;
- logs where tenant data appears.

Knowing an identifier must never grant access.

---

### 4. Platform authority is explicit

Platform Administration is more privileged than ordinary organization administration.

Membership in GildOps' own Organization is not Platform authority.

Platform permission must be checked explicitly.

---

### 5. Use narrow privileged doors

Privileged operations should be represented as narrow operations with the minimum required grant.

Prefer:

```text
verified webhook
↓
specific machine identity
↓
specific RPC/function
```

over:

```text
provider webhook
↓
general service-role client
↓
unrestricted database
```

---

### 6. Secrets are not application data

A secret may be accepted, stored and used.

It should not be casually readable back through the application.

Where possible:

```text
write secret
↓
store by reference
↓
machine resolves when needed
```

rather than:

```text
store
↓
list plaintext
↓
render in UI
```

---

### 7. External input is untrusted

Treat as untrusted:

- form input;
- route/query parameters;
- headers;
- webhook bodies;
- OAuth callbacks;
- uploaded files;
- provider responses;
- AI-generated text/tool arguments;
- imported data.

Validation must happen at the appropriate trusted boundary.

---

## Actor model

Canonical actor categories are:

### Account user

A non-anonymous authenticated Person.

May hold one or more Organization Memberships.

May also hold explicit Platform authority.

---

### Anonymous/external user

A narrowly scoped authenticated or public actor used for flows such as:

- public booking;
- proposal review;
- customer portal;
- public form submission.

An anonymous Supabase session is authenticated at the identity-provider level, but it is **not** an operator account.

It must never be treated as a normal Organization member merely because `auth.uid()` exists.

---

### Machine actor

A narrowly scoped machine identity used for a specific trusted operation.

Examples:

- payment webhook;
- platform billing webhook;
- voice webhook;
- automation runner;
- integration operator;
- provider operator.

A machine actor should hold only the database/API capability required for its operation.

---

### Provider caller

An external provider calling a webhook or callback.

Provider identity must be proven using the provider's supported authenticity mechanism before privileged processing.

A provider-supplied tenant ID is not authorization.

---

### AI agent

An AI model is not an independent authority.

The effective actor is the person/system context under which the tool is invoked.

AI tools must preserve that scope and permission boundary.

---

## Authentication

Authentication proves identity.

GildOps uses Supabase Auth as the primary human authentication authority.

Do not introduce a duplicate application user table to become a competing identity source.

---

### Supported authentication concepts

The identity architecture may support:

- password;
- OAuth;
- email verification/code flows;
- password recovery;
- future MFA/passkey capabilities where implemented completely.

The application must distinguish:

```text
normal authenticated session
recovery proof
fresh reauthentication proof
anonymous session
provider/OAuth account
```

These are not interchangeable security states.

---

## Password policy

Current password policy should enforce a strong minimum while allowing long passphrases.

Canonical requirements:

- minimum length: **15 characters**;
- accept long passwords/passphrases of at least **64 characters**;
- do not impose composition rules that encourage predictable substitutions unless a provider forces one;
- do not expose whether a login email exists through sign-in/recovery error wording;
- use leaked-password protection on hosted environments where available.

Exact hosted-provider toggles belong in `docs/deployment.md`.

---

## Sign in

Password sign-in should return one generic rejection for:

```text
unknown account
wrong password
```

Do not expose account enumeration through different messages.

OAuth sign-in redirects must use application-controlled return addresses.

Do not accept an arbitrary request-controlled redirect destination without validation against an explicit allowlist.

### Return after sign-in

A signed-out visit to an operator page returns there once sign-in completes (`web/lib/route/return-path.ts`):

- The proxy sends the visit to `/login?next=<path and query>`; the sign-in and sign-up pages carry it in their forms and between each other. Google sign-in and email verification hold it in a 30-minute `httpOnly` cookie for their callback, written only when that attempt starts and cleared when it ends; a password sign-in clears any left behind.
- Only `/organizations/{uuid}/…` and `/settings…` are accepted, normalized as a same-origin path, without fragment, backslash or control characters. It is checked when written and again when read.
- A business path is honoured only for an active member of that business; otherwise sign-in lands as if nothing had been asked for. The page opened then applies its usual authorization, so a return address never grants access.
- Precedence: invitation being accepted, requested page, ordinary landing. Nothing remembered from the public site takes part: a member always lands in a business they belong to, and the welcome page is only for somebody with none. Accepting an invitation lands on that business's Home, even when the earlier link was in the same business. A signed-in visit to `/login?next=…` goes straight to the checked page.
- Password recovery, invitation email links and Connection callbacks take no return address.

---

## Password recovery

Password recovery must:

- avoid revealing whether the address exists;
- use a provider-issued recovery/email-code proof;
- require fresh recovery authority before setting a new password;
- reject ordinary authenticated sessions as recovery proof;
- use fixed/validated redirect destinations.

A recovery link is not equivalent to knowing the current password.

---

## Signed-in password change

Changing a password from Account settings is a sensitive operation.

Required behavior:

```text
current password
new password
new password confirmation
```

The application must verify the current password against the acting account.

Do not rely solely on session age or a rendered password form.

Where the auth provider also supports secure password-change/reauthentication enforcement, enable it.

A temporary verification session must not replace the actor's active session or widen authority.

---

## Email change

Email is part of identity.

Changing it requires stronger proof than editing cosmetic profile metadata.

Required behavior:

1. verify the current actor;
2. obtain fresh proof tied to the current identity;
3. propose the new email;
4. use secure provider confirmation;
5. keep the existing address authoritative until the change completes;
6. issue security notifications according to provider capability.

Return URLs must be application-controlled or strictly validated.

User-editable profile metadata must not authorize the change.

---

## Personal profile

Personal appearance follows the same cosmetic ownership boundary. The dedicated
`account_appearance_preferences` table enables and forces RLS. SELECT/INSERT/UPDATE/DELETE
require `user_id = (select auth.uid())` and a JWT explicitly reporting a non-anonymous account;
missing or anonymous claims fail closed. `anon` receives no privileges. Ownership cannot be
reassigned to another account. Domain actions derive the account from verified `getUser`, accept
no caller-supplied user ID, and use the session client rather than service authority. Appearance
never decides membership, permissions, billing, branding or published website design.

Where a business's app starts (`app_style_settings`) is the Organization's: members read it,
`organization.manage` writes it, RLS is forced and `anon` has no privileges.

Personal display-name/profile metadata is cosmetic.

It may improve UI presentation.

It must never decide:

- organization membership;
- role;
- capability;
- Platform authority;
- billing authority.

Organization-specific names belong to Membership/business context.

---

## Sessions

A session represents authenticated continuity.

Security-sensitive behavior must account for:

- session creation;
- expiration;
- renewal;
- logout;
- privilege changes;
- recovery/step-up proof;
- anonymous vs account identity.

A long-lived active session should not automatically satisfy every high-risk operation forever.

Sensitive actions may require fresh proof.

---

### MFA and session-management features

MFA, device/session listing, sign-out-other-sessions and recovery flows must be implemented as complete security journeys.

Do not expose an MFA enrollment switch and describe the account as MFA-protected unless:

- sign-in actually challenges appropriately;
- recovery is defined;
- sensitive operations enforce the required assurance level;
- loss/recovery behavior is safe.

Current implementation status belongs in `docs/roadmap.md`, not here.

---

## Organization authorization

CRM Opportunity creation requires `opportunity.create`; editing and stage movement require `opportunity.update`. Customer permissions grant neither. Stage configuration requires `field.manage`. Application actions check these capabilities, and tenant RLS plus column grants enforce them for direct authenticated database writes. Read access follows ordinary Organization Membership, with no new commercial module gate. Existing administrators with `organization.manage` receive the two Opportunity capabilities through a forward backfill; newly provisioned full roles use the canonical capability registry. No Opportunity or stage deletion grant is provided.

CRM Follow-up creation, editing, completion and cancellation require `follow_up.manage`, checked in server actions and RLS. Administrators receive the authority through a forward backfill; reduced roles receive no implied authority from Customer or Opportunity permissions. Follow-up routes and actions also check resolved feature entitlement/activation. Database column grants protect tenant/Customer identity, creator and completion attribution; the invoker trigger owns completion evidence and Events. Completed/cancelled records are immutable to authenticated callers, and deletion is not granted. Composite references enforce tenant scope and the attached Opportunity's Customer independently of application checks.

Taking someone off the Dialer call list requires `call_list.remove`, separately from `follow_up.manage`. The `call_list_removal_guarded` trigger refuses, for any caller without it, cancelling an open Call task or changing its kind, so the Tasks screen, the `crm_follow_ups` compatibility view and every function are held to it. `remove_from_call_list` checks it, cancels only the named open Call task and needs no task permission; cancelling a callback also needs a reason, which is recorded. Unrestricted administrators (roles holding every permission that existed before the release) received it by forward backfill; every other role, including roles that manage tasks or change business settings but were otherwise restricted, receives it only explicitly. Contact import decisions (`decide_import_row`, `skip_undecided_import_rows`) require `integration.manage` in the run's organization, like staging and applying; deciding a row also needs `customer.read`, because it chooses between existing contacts.

Contacts have four permissions that are granted and revoked independently: `customer.read` (View contacts), `customer.create` (Add contacts), `customer.update` (Edit contacts) and `customer.delete` (Delete contacts). Platform authority grants none of them.

- `customer.read` is enforced by row security on `contacts`, `contact_people`, `contact_companies`, `contact_affiliations`, `customer_locations` and contact events, so every route, export, agent tool and direct query that reads them is held to it. Invoker functions and views (the directory, CRM dashboard counts, `customers_not_contacted`, the assistant's tools) inherit it; definer functions that name contacts check it (conversation and form-response suggestions, Marketing's contact search, audience member names and linked inquiry names). Another workspace's record that refers to a contact (a task, opportunity, job, invoice, call or conversation) stays readable under its own rules; only the contact behind the reference is withheld, shown as a generic "Contact". The Contacts directory, its stage board and contact pages are refused (not found) without it, and CRM Home and CRM search leave contacts out rather than loading and hiding them. Removing `customer.read` from a role takes effect on the next request.
- The Dialer's disclosure for `call.place`: `call_list_contacts` returns the name, email, phone number, contact type and business (primary active affiliation and title) of contacts that have an open Call task, and nothing else of the directory; `dialer_contact_candidates` matches a number the caller already has, with the same fields; `call_contact` returns the same fields for the one contact a call of this business is linked to, to a member holding `call.place` or `customer.read`, and nobody for a call linked to no contact. None of them matches by name, and none links a call to a contact.
- Who may ring which number: `open_call` (definer rights since `20261217100000`, checking membership of the named business and `call.place` itself, as the `calls` insert policy did) refuses, with `42501` and a message naming manual dialing, a destination that is not the recorded number of a contact on the call list or one the member may view, nor a real number the business received a call from (a withheld caller, or a carrier's stand-in number for one, is never a destination), unless the member holds `call.dial_manual`. A callback with no contact is returned through this same rule, on its originating call's number; nothing typed, read from a note or suggested by an AI is a destination. The check reads the member's own business only. The rule itself, `app.outbound_destination_allowed`, runs with definer rights and is executable by `authenticated` (never `PUBLIC` or `anon`), as it was when `open_call` ran with invoker rights; it answers true only to a member of the named business who holds `call.place` (`20261119171617`), so asking it directly says nothing about another business's contacts, call list or received calls. `call.dial_manual` was granted by forward backfill to unrestricted administrators alone; role managers can grant it only while holding it. The call list reads (`call_list_page`, `call_list_counts`) are the Dialer's disclosure for `call.place` or `customer.read`, scoped to the member's business, with the same contact fields as `call_list_contacts`. `schedule_callback` needs `follow_up.manage` and `call.place` or `customer.read`, reads only the named call of the member's business, and writes only that call's callback or the contact's entry it was told to move; it needs no contact and no `customer.read`. `callback_context` has the same disclosure as the call list. Rescheduling, reassigning and completing a callback are ordinary task updates under the task policies; `callback_of_call_id` and `cancel_reason` are not writable by members, and a contactless task cannot be inserted directly. `record_call_attempt` needs `call.place` and records only the member's own outbound call, once, to the task's own number; `open_call` calls it in the same transaction when a call is placed for a task, so a call list entry the client names is checked by the database, and one that is closed, of another business or for another number refuses the call with `42501` without saying which. `create_contact_for_call` (definer rights) needs `customer.create`, `customer.read` and `call.place` in the call's business, locks the call, refuses one already linked, and then runs the canonical contact creation and `link_call_customer`, each checking its own permission again; nothing is created unless the link is made. Create and link's list of contacts already using the number needs `customer.read` and `call.place`. `dismiss_call_follow_up` needs `call.place` and refuses a call with an open callback. `link_call_customer` needs `call.place` and `customer.read` (choosing who a call was with is browsing the directory), and moves the call's open callbacks with it. The call list and its callbacks come with the Dialer; the Tasks feature is needed only to put contacts on the list. Dialer entitlement is enforced in the database as well as the application: `app.dialer_available` (definer rights, granted to no signed-in role) answers whether any of the Dialer's calling Features is entitled, implemented and not switched off, by the resolver's rule (`app.feature_available`); the `callback_requires_dialer` trigger on `crm_tasks` refuses, with `42501`, any insert or update of a callback by a signed-in caller in a business without it, so no RPC, task policy or direct update reaches round it, and `record_call_attempt` and `dismiss_call_follow_up` refuse the same way. It asks only about the caller's own business, after the membership check, so it reveals nothing about another. Writes with no signed-in person (carrier ingestion, finalization, reconciliation, migrations) are not member use of the Dialer and are not refused; ordinary tasks are untouched. Entitlement, feature activation, membership, role permissions and the destination rule remain separate checks. Removed and suspended members are refused by every one of these, as by every tenant read.
- Outbound numbers: a number named by a browser is an intent. `resolve_outbound_number` honours it only when it is, at that moment, an eligible candidate for the asking member (assigned to them, the business's default, or shared and the member holds `call.place`), in that member's own business, for the kind of call the server derives; anything else is refused and nothing is substituted. The kind of call (`app.outbound_call_use`: return call, customer call or sales call) is read from the destination and the call list entry, never from the request, and an entry that is not for the number being rung counts for nothing, so no label a member chooses unlocks a number. Source and destination are separate checks in `open_call`: the destination rule above, and the number called from, which must be an eligible candidate (not paused, permitted for that kind of call) or the call is refused with `42501`; the call records the kind of call and the number asked for. Members hold no insert privilege on `calls.conference_name`, so a carrier room exists only through `open_call` or the carrier's own reports. The calling service asks `call_leg_permitted` (definer rights, membership and `call.place`) under the person's own token before it reads the business's calling credential to ring anyone: the room must be a live call of that business, the number rung from must be the call's own, and the person rung its customer or a participant recorded first; a refused leg reaches neither the credential nor the carrier. A pause stops new outbound calls only, never inbound calls or calls in progress. Sharing a number, its outbound uses and its pause need `organization.manage` (`set_phone_number_outbound_sharing`, `configure_phone_number`, `set_phone_number_outbound_restriction`), are recorded as events, and have no direct write. No automation, AI agent or trusted server process places outbound calls today; when one does, it opens calls through the same `open_call` and leg checks under an identity with its own membership and permissions, and does not skip the Dialer entitlement, the usage policy or the destination rule. Adding people to the call list is choosing contacts, so it needs `customer.read` as well as `follow_up.manage`.
- `customer.create` without `customer.read` can add a contact (`create_contact` returns only its id) but not open, find or import it; the intake dialog offers no View contact and imports are not offered.
- `customer.delete` governs `archive_contact`, `restore_contact`, `delete_contact` and `contact_removal_check`. Only unrestricted administrators received it by forward backfill; changing business settings, editing or task permission never implies it. A role manager can grant it only while holding it, so a business with no unrestricted administrator has nobody able to grant it until GildOps support assigns it. Permanent deletion is refused while any record the business must keep refers to the contact (`data.md`), and the refusal names only kinds of record. Deleting removes the contact's location links, any place nothing else uses and the person's values in import history, while their source links stay marked so imports cannot quietly add them back (`data.md`). Removing someone from the call list (`call_list.remove`) never deletes a contact.
- Role managers cannot grant a permission they do not hold (`app.assert_may_grant`), which covers the new permissions.

Catalog delivery associations require membership, `price.manage`, usable Billing and a same-Organization active Work type. Work type archive/restore and dependency-checked deletion retain `field.manage`; no direct client archive write is granted. Database triggers block new Work and online booking for archived types while preserving updates to existing Work. Customer quote creation retains the existing `build_catalog_proposal` boundary (`price.manage`, membership and usable Billing); pricing independent Work retains `work_item.price`. Accepted-quote delivery requires `work_item.create`, verifies the proposal Organization and accepted status, derives the customer and delivery type, and creates no second monetary offer. Delivery provenance is command-owned and its customer cannot be reassigned. Existing invoice issuance and snapshot permissions are unchanged.

Organization access flows through:

```text
Person
↓
Membership
↓
Role / capabilities
↓
requested operation
```

Membership answers whether the Person belongs to the Organization.

Capabilities answer what they may do.

Only an **active** Membership answers yes. Suspending or removing a Membership (`suspend_membership`, `remove_membership`; undone by `restore_membership`) requires `role.manage` and every permission the member's role holds, refuses the caller's own Membership and records an attributed `membership.*` event. Every membership check — `app.current_tenant_ids`, `app.current_membership`, `app.current_role_id`, `app.has_capability`, `app.member_has_capability`, `app.tenant_ids_with`, `app.is_organization_member`, operating-organization membership, and the commands and routing that read memberships directly — asks for an active Membership, and runs on every request, so access ends on the next request whatever authentication token the person still holds. Application organization resolution filters to active Memberships too, because platform staff with `platform.organizations` can read every Membership row. Reads that only name people on history (`member_display_names`, owner and participant labels) still see every Membership, and co-members of an Organization can read its suspended and removed Memberships. A new or changed reference to a Membership (number assignments, call route targets, conversation and case assignees, task, opportunity and campaign owners, resources) must name an active member, enforced by trigger; unchanged references on existing records are left alone. A website conversation claim names a person rather than a Membership, and only the claimant may reply or resolve, so suspension and removal hand the member's claims back to the queue instead of leaving the conversation unanswerable. Platform authority is independent: suspending a Membership changes no `platform_staff` row.

---

### Roles

Roles group capabilities.

Roles are organization-owned.

A role assignment is not a global Person attribute.

The same Person may have different Roles in different Organizations.

Creating, editing, assigning and deleting a Role each require `role.manage`, enforced in the database. `role.manage` is not every permission: a member can only give what they hold. The database (`app.assert_may_grant`) refuses a role manager who adds a permission they lack to any role, their own included, or who puts anyone, themselves included, on a role that holds more than they do, whether by adding, reassigning, inviting or renewing an invitation. Removing permissions and renaming are not restricted. The rule does not apply to writes with no signed-in person or by someone not yet a member (founding a business, accepting an invitation, platform provisioning), which have their own checks. Consequence: a business whose only administrator steps down to a narrower role cannot climb back without another member who holds the permissions. An Organization always keeps at least one active member who can manage roles; every change that could break this (a role assignment, a role edit, a suspension or removal) takes a per-organization transaction lock before checking, so two concurrent changes are checked one after the other. A Role is deleted only when no member holds it and no open invitation names it (`public.delete_role`); nobody is moved off a Role as a side effect of removing it.

---

### Capabilities

Capabilities describe operations, not UI placement.

Prefer concepts like:

```text
customer.manage
role.manage
integration.manage
billing.manage
call.place
message.send
report.read
```

over concepts such as:

```text
sidebar.settings.access
show_button_x
```

UI projection consumes authorization state.

It does not define it.

---

## Server-side enforcement

Every protected route/action must establish authoritative context on the server/trusted boundary.

A client-visible check may improve UX, but direct requests must still fail without authority.

Examples of protected boundaries:

- server actions;
- route handlers;
- domain mutations;
- database functions;
- table policies;
- API endpoints.

---

## Row Level Security

RLS is a primary tenant-isolation control.

For tenant-owned data, policies should derive access from authenticated tenant relationships rather than browser-supplied claims.

Critical rules:

- RLS enabled and forced where the model requires it;
- tenant reads/writes restricted by Organization;
- capability-sensitive operations checked by policy/function;
- cross-tenant references structurally prevented;
- public/external policies deliberately narrow.

Do not treat a filtered application query as tenant isolation.

---

## Tenant-scoped schema rules

Tenant-owned rows normally carry `organization_id`.

Tenant-sensitive uniqueness and exclusion constraints should include Organization scope unless the identifier must be globally unique by design.

Examples of legitimate globally unique public identifiers may include:

- invitation token;
- public hostname;
- other externally presented opaque locator.

Such exceptions must be explicit.

---

## Cross-tenant relationships

If a row relates two tenant-owned records, persistence must ensure they belong to the same Organization.

Do not rely on:

```text
load record A
load record B
compare organization IDs
insert relation
```

alone where a database-level composite relationship can prevent the invalid state.

---

## Platform Administration security

Platform is a distinct privileged scope.

The application presents Administration in GildOps' organization context. That route context is
presentation, never a database authorization credential. Direct RPCs and privileged RLS branches
require the caller's live, granular platform capability independently of the URL, tenant Membership,
JWT profile metadata or whether a control was rendered.

### GildOps' operating organization

GildOps' own organization is identified by one platform-controlled value,
`platform_settings.operating_organization_id`. A Plan (including `gold_internal`), an organization's
name and platform authority never establish it; the Plan decides only that organization's
entitlements.

A Platform route requires three independent facts: the requested organization is the operating
organization, the caller holds an actual Membership of it, and the caller holds the required live
platform capability. Platform authority grants no Membership, and Membership grants no Platform
authority.

Clients can neither read nor write the setting. `caller_operating_organization_id()` returns it
only to a member of that organization. When it is unset, Platform is unreachable. The bootstrap
designates it once and then refuses any other organization; the stored value cannot move to another
organization in a single write, and the organization cannot be deleted while it is designated.

### GildOps' own Finance

GildOps sells and accounts through its operating organization's Finance (ADR-057). Platform records
keyed by the buying business (plan assignments, agreements, the billing provider's subscription
copy, usage costs) take the operating organization as their seller through three database helpers:
`app.platform_seller_id()`, `app.platform_seller_member()` (the caller is a member of it) and
`app.platform_seller_has(permission)` (the caller holds that permission in it). Platform staff
status is an input to none of them, so platform authority opens no GildOps Finance record; when no
operating organization is configured all three refuse.

Four tenant permissions govern selling and its economics in any business's Finance:
`subscription.read` (see customers' subscriptions), `subscription.manage` (start and change them),
`cost.read` (supplier costs, cost to serve and margins) and `cost.manage` (record supplier costs and
economics assumptions). They were granted by forward backfill to unrestricted administrators only
(`20261120000001`, and `subscription.read` also to every role holding `subscription.manage` in
`20261121000001`); other roles receive them explicitly from someone who holds them.

In GildOps' operating organization they are the whole authority over GildOps' money
(`20261121000001`): every former `platform.commercial` function, policy and view now checks
`app.platform_seller_has(...)` or its refusing form `app.require_platform_seller(...)` —
subscriptions, agreed prices, terms, charges, credits and billing-provider state with
`subscription.read`/`subscription.manage`, supplier rates, cost components, revenue and economics
with `cost.read`/`cost.manage`, plan creation (`create_plan_item`) with `price.manage`. A member of
GildOps holding every platform permission and none of these reads and changes none of it, and
platform staff outside GildOps read nothing. A customer business keeps reading its own plan, agreed
price and allowances, and never GildOps' costs, billing-provider references or another customer's
records (`finance-gildops-commercial.test.ts`). `cost.read`
and `cost.manage` are marked sensitive in the role editor. They also govern a business's own expected
costs: the cost lines on its priced items and the time and cost per hour of its Work types' stages
(`price_book_item_expected_costs`, `work_item_status_expected_costs`) are read only with `cost.read`
and changed only with `cost.manage`, because a cost rate states what the business pays its people and
suppliers. Prices stay readable to every member as before.

---

### Platform staff permissions

Platform authority should be granular.

Examples of control-plane areas include:

- organizations;
- providers;
- plan switch lists and starting templates;
- AI runtime;
- failures/operations;
- Developer (technical registries).

A person who can sell or operate GildOps' business should not automatically gain provider credentials or global tenant administration.

The five platform permissions are enforced at the database boundary. None reaches money: GildOps' prices, subscriptions, supplier costs and margins answer only to Finance permissions held in its operating organization (ADR-057).

| Capability | Privileged operations |
| --- | --- |
| `platform.organizations` | Provisioning, audited support sessions, tenant connection diagnostics, resolved allowance/credit inspection, which plan a business holds and its billing-provider status (to enforce and explain service access), lifecycle inspection, designating the operating organization and existing-tenant association. Association also requires seller `customer.update` and receiving-tenant `organization.manage`. |
| `platform.catalogue` | What GildOps offers, apart from money: plans' switch lists (grants, feature overrides, allowances, whether billed; edited on the plan's Finance record together with Finance's pricing permission) and starting templates (save, publish, rename, refile). Shown as "Plan switch lists and starting templates". |
| `platform.developer` | Engineering the platform (ADR-062): catalogue Product/Module/Feature metadata and implementation state, runtime mappings, legacy line-item metadata, meter observations, connectors, connector apps and the features they support, connector logos, unpublished connectors and connector usage counts, and provider services read beside the registry. It also unlocks Administration → Developer → Navigation design in GildOps' operating organization (`INTERFACE_DESIGN_CAPABILITY`, ADR-056, ADR-064), which changes only the requesting browser's sidebar layout; its former Studio address redirects there only after the same guard. It grants no organization administration, provider operation or Finance access. Developer inspection is read-only by default; a mutating Developer operation needs its own authority, environment scope, validation and an audit record, and no privileged database connection, machine credential or environment secret reaches the browser or an Agent. Every staff row that held `platform.catalogue` when it was introduced also received it. |
| `platform.providers` | Provider accounts, credential writes, bindings/resources, provider-service configuration and AI runtime assignments. |
| `platform.health` | Operational failures and the bounded health summary, including counts and recent organization metadata. It does not grant raw rates or provider-account records. |

`app.has_platform_capability` and `app.require_platform_capability` read the current staff row.
Revocation applies on the next statement/request without signing in again; null/unknown
capability requests cannot satisfy the raiser. Staff may read only their own staff row and have
no grant to issue themselves capabilities. Organization identity/provider-definition reads
explicitly admit the capabilities whose workflows need them; tenant Membership and public
catalogue branches retain their independent scope.

An accepted-proposal handoff requires `platform.organizations`, seller `customer.update`
and accepted proposal state. It uses ungranted internal plan-writing cores, so provisioning the
accepted terms does not require the salesperson to hold Finance's `subscription.manage`. Direct
handoff-table INSERT is revoked. The internal GildOps bootstrap requires organization authority:
designating the operating organization, and granting Membership and the internal package, is
provisioning. Once the organization is designated, the bootstrap leaves its current base Plan
unchanged.

Human commands retain explicit execution grants, pinned empty search paths and command-level
checks before privileged reads/writes. Internal cores have no client execution grants.
Provider/webhook/worker identities retain their existing narrow doors. Human credential disclosure
uses only the explicit, audited Reveal command (ADR-059), never a general machine bypass.
Tenant policies remain scoped to Membership
and tenant capabilities; a platform capability grants only its named control-plane projection.

---

### Support access

Cross-tenant support should be explicit and auditable.

A Platform staff member inspecting or assisting an Organization should use a defined support/control-plane mechanism.

Do not implement “staff bypasses RLS everywhere” as the ordinary support model.

---

## Entitlement security boundary

Entitlement answers whether the Organization may use a commercial capability.

Authorization answers whether the actor may operate it.

A protected mutation may therefore need both:

```text
organization entitlement
+
actor capability
```

UI gating alone does not satisfy either.

In the database, a command asks entitlement through `app.require_feature(organization, feature_key)`, the refusing form of `app.feature_available`. That function states the authoritative resolver's rule (`organizationResolvedFeatureStates`) for one Feature: implemented; granted by the current base Plan and Add-ons, or, with no current base Plan, by the legacy paid module the Feature maps to; and not switched off by the business. A current Plan is authoritative: an older legacy purchase does not add a Feature the Plan leaves out. Neither function is granted to a signed-in role. A command makes its own membership and capability checks first and asks the Feature after, so a caller outside the business, or without the permission, receives the same refusal as before and learns nothing about what that business holds. A missing Feature is refused with `42501` and detail `feature_unavailable`, which the application turns into its own sentence; an unknown Feature key is refused as a defect (`22023`), never treated as available.

Saved pricing scenarios (`20261222190000`, ADR-073) hold cost figures, so they follow cost confidentiality, not the Product pricing view. Reading a scenario, its revisions, History and Compare needs an active membership, a pricing Feature (Price book or Quoting) and `cost.read`, answered by `app.pricing_scenarios_readable` inside the row policies; every change (save, restore, duplicate, rename, archive, bring back, refresh the catalog price) also needs `price.manage`, through `app.require_pricing_scenario_manager`, which tells a missing Feature (`feature_unavailable`) from a missing permission. These are existing capabilities; no role gained one. Of the standard roles, Administrator reads and changes scenarios; Manager and Sales (`report.read` without `cost.read`) keep the unsaved calculator and receive no saved scenario; the others never had Product pricing. A suspended member, a revoked capability and another organization's member are refused at once, because the checks count only active memberships. Without `cost.read` the page loader reads no scenario, a shared address naming one is not found, and lists, searches and counts return nothing, so no name, amount, identifier or revision detail reaches the browser. The calculator's catalog comparison reads only selling prices, never expected costs. No API role may write either table or run the internal functions, and the server actions ask the same rules before calling the database.

Saved offerings (`20261223100000`, ADR-074) use the same rights without change: the Offerings view is offered as Product pricing is, and every member offered it may simulate an offering in the browser; reading saved offerings and their history, and referencing a pricing scenario, need `cost.read` through `app.pricing_scenarios_readable`; saving also needs `price.manage` through `app.require_pricing_scenario_manager`. Without `cost.read` the page loader reads no offering and no expected cost, and an address naming an offering is not found. `save_pricing_offering` reads catalog items and scenario revisions only in the caller's business. No API role may write either table or run the calculation, and the server actions ask the same rules before calling the database.

Saved forecasts (`20261227130000`, ADR-077) are read through `app.pricing_forecasts_readable` (membership, `cost.read` and the Package economics feature, GildOps' own plan) and saved only through `save_pricing_forecast`, which also needs `price.manage`. The offering a forecast starts from is read only in the caller's business. No API role may write either table or run the calculation, and the server actions ask the same rules first. A competitor's source is opened as a link only when it is a web address.

Invoicing is enforced this way (`20261222120000`): `issue_invoice`, `issue_direct_invoice`, `issue_invoice_from_proposal`, `issue_subscription_invoice` and `record_payment` each require the `invoices` Feature beside `invoice.issue` or `payment.record`. A member cannot give the business a Feature: purchase terms and Plan assignments have no client write, and switching a legacy module on without a paid term adds nothing. Processor settlement (`record_provider_payment`, `apply_platform_invoice_event`) has no signed-in person and is not a member using invoicing; it is unchanged. Reading invoices and payments is unchanged. The remaining Finance commands follow the same rule (`20261222160000`), each asking its own Feature and nothing of the legacy Billing module: `build_catalog_proposal` asks `quote_creation`; `set_catalog_delivery_type` and one-off catalog items (`create_price_book_item`, `update_price_book_item` and the `price_book_items` insert and update policies, through `app.price_book_change_allowed`) ask `price_book`; `create_recurring_price_book_item`, `create_plan_item`, `record_item_price`, `set_item_addon` and `record_item_usage_price` ask `recurring_items`; `app.require_subscription_manager` asks `subscriptions`; `app.may_email_invoices` asks `invoices`; and `app.expenses_allowed`, which guards expense reading and writing, asks `expenses`. No function or policy in `app` or `public` asks `usable_modules` for Billing any more (`finance-feature-entitlement.test.ts` holds that). Sending a proposal, expected-cost lines and provider prices follow their Features since `20261222170000` (ADR-072). Pricing Work by hand follows Quoting since `20261222180000`: `add_work_item_priced_line` (definer rights) refuses a non-member, a member without `work_item.price` or Work in another business (42501, not found), then a business without `quote_creation` (42501, `feature_unavailable`). No signed-in role may insert a priced line directly, so no typed amount can be written; every line is copied from the catalog by `app.copy_catalog_price_to_work`, which no API role may call. Online booking prices its Work through that copy without Quoting; accepting a proposal keeps its own rules (`priced-line-sources.test.ts`).

---

## Machine identities

Machine writes must be attributable and least-privileged.

Use distinct machine roles/identities where operations have different authority.

Examples:

```text
payment webhook
platform billing webhook
voice webhook
automation runner
integration operator
provider operator
exchange-rate importer
invoice document writer
```

Do not let one machine role inherit unrelated grants merely because both run in `apps/api`.

The exchange-rate importer (`exchange_rate_importer`, actor `…00d1`) is the only identity that records a published exchange rate. `apps/api` acts as it only after the caller's own session shows membership of the operating Organization, and only with a rate it has just fetched from the Bank of Canada itself, so no caller can supply a rate. It holds two executes and no table grant: read the latest recorded Bank of Canada rate for a pair, and record one.

The invoice document writer is the only identity that stores or records an issued invoice's PDF or a retained logo. It acts in `apps/api` after the person's own session shows they may issue that business's invoices. It draws the bytes itself, chooses the storage name and computes the checksum. A member never supplies any of them.

---

### Machine token/signing material

Credentials capable of minting trusted machine tokens are highly sensitive.

They belong only in trusted server environments.

They must never enter:

- browser bundles;
- `NEXT_PUBLIC_*`;
- committed source;
- user-visible responses.

Migration away from legacy signing mechanisms should preserve narrow role semantics rather than replacing them with a general privileged key.

---

## Secrets and credentials

Different secret classes have different owners.

### Platform provider credential

Organization provider-resource administration requires `platform.providers` independently of
`platform.organizations`. Organization-management tabs and connection diagnostics require the
latter; provider operations do not grant either tenant Membership or tenant application permissions.
The organization-area layout checks common Administration scope and each page checks its exact
authority. Tab visibility is courtesy; direct page requests and commands enforce the same boundary.

Owned by GildOps Platform Administration.

Example:

- API key for a GildOps-managed provider account.

Tenant users must not read it.

Platform provider-account credentials may be revealed explicitly by an operator with live
`platform.providers` authority and membership in the configured operating organization (ADR-059).
`reveal_provider_account_credential` enforces both requirements and records actor/account in the
operating organization's events before returning the value. Disabled accounts remain inspectable.
No audit payload contains the credential. The API uses the caller's token and returns `no-store`.
Normal account/page/list reads contain metadata only. The interface starts with fixed dots and
fetches the value only on Reveal; Hide, Escape, tab hiding, window blur, 30 seconds or unmount clear
the display. A fresh Reveal reauthorizes. Masking does not encrypt a value or recall a copied value.

---

### Tenant Connection credential

Owned by an Organization's relationship with an external Connector.

Example:

- OAuth token for the Organization's Google account.

The credential is used only for that Connection/Organization.

---

### Voice provider credential and conversation tokens

`/ai/voice` proves the caller with their own token; the database decides permission, entitlement, the draft's revision and the allowance (`admit_voice_agent_test`). Only the `provider_operator` machine role reads the credential, the provider's agent id and the test records, and none of them is returned. The browser sends the agent, the draft number and a test id of its own; a provider agent or account id is never accepted from it. What it receives is a short-lived token for one conversation with an agent that has no tools. A provider's refusal reaches a business in GildOps' words, without the provider's text or whose key failed. Voices made in the shared provider account are withheld from every business except the operating organization, both in the list and again when a test starts.

### Secret Reference

A private value explicitly given by an Organization for a stated application purpose.

A Secret Reference is not:

- a Provider Account credential;
- an OAuth Connection;
- a generated provider resource secret.

The ordinary application may list:

- name;
- purpose;
- status;
- last-use metadata;

without reading the secret value back.

---

### Generated provider resource secret

A secret generated/provisioned for a concrete provider resource.

Only the machine/provider operation that needs it should resolve it.

---

## Secret handling rules

- never log secret values;
- never return plaintext secrets from ordinary list/read APIs; the explicit audited provider-account Reveal command is the exception defined above;
- retain a disclosed provider-account credential in UI memory only while explicitly revealed; never persist it in browser storage;
- use write-only/rotate operations where possible;
- distinguish credential existence from credential value;
- support disable/rotation without disclosing old material;
- avoid placing secrets in URLs;
- scrub provider/database error messages if they might echo secret input;
- reject browser-public environment prefixes for private credentials.

---

## OAuth

OAuth is a trust boundary.

Required properties:

- state/CSRF protection;
- fixed/validated redirect URI;
- organization/connection intent bound to the OAuth transaction;
- callback verifies expected state;
- provider errors handled without leaking secrets;
- tokens stored through the credential boundary;
- browser receives success/failure state, not provider secrets.

An OAuth callback does not become trusted solely because it arrives at the correct path.

Contacts import continuation accepts one application-owned intent, never an arbitrary return URL. Its HTTP-only, same-site, ten-minute cookie is tied to the OAuth browser nonce and organization; successful continuation also matches the API-verified organization. Both nonce and continuation cookies are consumed on return. Resuming intake rechecks current organization access, source permission and contact-write permission, and source/account selection remains tenant-scoped.

---

## Webhooks and provider callbacks

Every provider ingress follows:

```text
receive
↓
authenticate/verify provider
↓
validate payload
↓
deduplicate/idempotency check
↓
resolve authoritative target
↓
execute narrow canonical operation
↓
record result
```

Provider signatures/tokens must be verified before privileged mutation.

Do not trust:

- organization ID;
- customer ID;
- amount;
- currency;
- sender;
- resource ownership;

solely because a provider payload supplied them.

Where possible, resolve authoritative facts from a previously stored provider/resource relationship.

---

## Replay and idempotency

External providers retry.

A webhook or callback may arrive:

- twice;
- out of order;
- late;
- after local state changed.

Handlers must be safe under retries.

Use:

- provider event IDs;
- resource IDs;
- idempotency keys;
- monotonic lifecycle rules;
- reconciliation state;

as appropriate.

A delayed callback must not regress a lifecycle that has already advanced beyond it.

---

## Public and anonymous access

Public access should be task-scoped.

Examples:

- booking;
- form submission;
- portal;
- proposal review;
- public website.

Public access must not infer broad tenant authority.

---

### Public locators

Externally presented identifiers should be:

- unguessable where secrecy is part of the control;
- globally resolvable when the caller cannot know Organization first;
- lifecycle/revocation bounded where applicable.

A token that identifies a portal/proposal session should cease granting access when revoked/expired according to its domain lifecycle.

A website preview link (`/shared/{token}`, ADR-075) opens one version of one website and carries no session. `shared_public_site` and `answer_public_site_share` are its only readers for a signed-out caller; both refuse a link that was turned off or has ended, and the answer must name the version the link shows. The proxy sends it uncached, unindexed and without a referrer.

---

### Anonymous sessions

An anonymous identity may be useful so RLS/event attribution still has an actor.

It is not an operator account.

Anonymous actors must be prevented from:

- founding Organizations;
- accepting operator privileges they are not eligible for;
- entering operator shell;
- using membership-only functions.

---

## File and import security

Uploaded files are untrusted input.

Enforce:

- allowed type/format policy;
- size limits;
- parsing limits;
- organization ownership;
- storage isolation;
- safe filename/path behavior;
- no executable interpretation unless deliberately sandboxed;
- output escaping.

Do not trust MIME type or file extension alone when content matters.

Imported rows remain untrusted until validated against domain rules.

---

## Organization Knowledge articles

Knowledge articles (ADR-069) are internal organization data under the ordinary rules: `app.has_capability` checks active membership only, so suspension or removal ends access at once, and platform staff authority never stands in.

- **Reads.** Row-level security on `knowledge_articles` and `knowledge_article_revisions` gives a member with `knowledge.edit` every article and revision of their organization, and a member with `knowledge.read` only published articles and, of their revisions, only the published one. Drafts, earlier revisions, archived articles and history are not readable without `knowledge.edit`. The list and search function `knowledge_article_page` runs with the caller's rights, so search never reaches text the caller cannot read. Pages that show drafts or history refuse members without `knowledge.edit` as not found, without saying whether the article exists.
- **Writes.** Signed-in members have `select` only. Every change goes through a `security definer` function that checks the capability, locks the article and compares the expected version (SQLSTATE `40001` when stale): create, save draft, publish, discard, restore, archive, restore from archive. A published revision cannot be updated, and cannot be deleted while its article exists, by any role including the database owner. Every change records an event (`entity_type = 'knowledge_article'`).
- **Isolation.** Revisions reference their article by `(organization_id, article_id)`, so a revision can never name another organization's article; functions look articles up by organization and id together, so an id from another organization is not found.
- **Signed-out visitors** have no grant on the tables or functions. **AI agents** read no article: nothing references the article tables except their own revisions, and agents answer from `ai_assistant_knowledge_sources` (published websites) only. No public route serves an article.
- **Content.** Article bodies are rendered by the shared Markdown renderer as React elements: no HTML is interpreted, and only `https` and `mailto` links are links.

## AI security

Tenant agent commands require `organization.manage`; operator execution additionally requires `assistant.ask` and entitlement. Published versions are immutable to clients. Configuration cannot grant the actor additional capabilities, add unregistered tools or activate unsupported channel runtimes. The loop dispatches only tools explicitly supplied for that request; public turns and safe previews cannot reach the global private-tool registry. Retrieved website text and incoming messages are untrusted reference data.

Public reply persistence is machine-only. Visitors may record inbound messages and request a fixed configured handoff message, but cannot forge assistant or staff reply text. Staff replies require `message.send` and a claimed conversation owned by the caller. Automated replies lock the conversation and refuse handoff/claimed threads. Public history requires the opaque visitor key and site, is rate-limited at the web boundary, and excludes private notes and staff identities. Inbound appends enforce the canonical rate limit inside the database command as well, so a direct anonymous RPC cannot bypass the write limit. Tenant evaluation reads are personal; public conversation oversight stays in Communications. Provider credentials and vendor costs remain platform-controlled.

AI output is untrusted application input.

A model can:

- hallucinate identifiers;
- generate malformed arguments;
- request unauthorized operations;
- follow malicious instructions embedded in retrieved content.

The tool boundary must enforce:

- allowed tool set;
- input schema;
- actor scope;
- Organization scope;
- authorization;
- entitlement;
- domain validation.

---

### Prompt injection and connected content

Content from:

- files;
- websites;
- email;
- connected apps;
- customer messages;

may contain instructions hostile to the agent.

Treat retrieved content as data, not authority.

Do not allow retrieved prose to redefine:

- system policy;
- permissions;
- tool availability;
- approval requirements.

---

### Connected tools

An agent may use a connected app's capability or an MCP tool only through a grant that names that agent and
that target. A grant is created by someone with `integration.manage`, is revocable, and stops working when
its connection, server, tool, resource or the agent itself is no longer live. An MCP tool always needs a
person's approval. For a native capability the member who asked the agent must also hold the permission for that
kind of data, so the agent cannot read more through a grant than its asker could. Approval repeats the whole
authorization at the moment it is given. The identity and Organization of an execution come from the runtime and the database,
never from model-supplied arguments. A third party's tool description, schema and result are untrusted data.
Outbound requests to a customer-chosen MCP address are limited by address checks and a pinned connection, and
by network egress controls the deployment must declare; see `docs/integrations.md`.

---

### Consequential actions

Where approval is required, record the intended action separately from execution.

The model must not be able to turn a proposed action into an executed write by changing textual output.

---

## Automation security

Automations are machine actors operating under Organization-defined rules.

Actions must:

- use canonical domain operations;
- respect entitlement;
- respect the authority granted to the automation runtime;
- preserve attribution;
- avoid general unrestricted credentials.

Automation rule authorship/management and automation execution are different privileges.

**Who can start a rule.** A rule starts from a Work event, and only the Work operations write those: `app.record_work_item_event`, which the API does not expose, records a change that has been made, under the signed-in person or the running rule. The `events` insert policy refuses the six actions in `app.automation_event_actions()` to every signed-in person, owners included, because an inserted event would start a rule without the change or its permission. A new trigger event is added to that function in the same migration. Members may still record other activity in their own business under their own name. A rule's own changes carry its id and name and start no further rule.

**What a run may be told.** `automation_run_steps` is read with its run, under the same permission, and no one may write it through the API. It names records and holds no recipient or message. `scheduled_task_health` is read only with `platform.health`; `record_scheduled_task` accepts each task from its own worker's role and keeps numbers only.

**What a member is shown of built-in workflows.** The registry is filtered on the server by Feature and permission. System workflows, source paths and requirements are never sent to an Organization page.

**Entitlement at execution.** The engine asks `app.automation_permitted` when a rule fires, when a message or tool call is claimed and again at the tool's execution context. Work queued before access was lost is therefore refused after it. Public booking asks `app.feature_operational` inside `create_booking` and `customer_reschedule_booking`; the page being closed is not the control. `customer_cancel_booking` does not ask it: an existing booking stays its customer's to cancel.

---

## Logging and audit

Logs should provide operational evidence without becoming a data leak.

Do log:

- request/event IDs;
- operation names;
- safe actor identifiers;
- Organization identifier where appropriate;
- provider event/resource references;
- success/failure category;
- timing;
- retry/reconciliation state.

Do not log:

- passwords;
- access tokens;
- refresh tokens;
- OAuth authorization codes;
- API keys;
- secret values;
- complete payment credentials;
- sensitive customer content without an operational reason.

---

## Security events

Material security-relevant actions should be auditable.

Examples:

- membership/role changes;
- invitation lifecycle;
- credential rotation;
- email/password changes where provider events are available;
- provider credential changes;
- Platform permission changes;
- support-session activity;
- entitlement/commercial changes with access consequences.

Audit evidence must be attributable.

---

## Error handling

Security errors should reveal enough to recover without leaking protected facts.

Examples:

Prefer:

> That email and password do not match.

over:

> No account exists with that email.

Prefer:

> Your role cannot manage connections.

over:

> RLS policy integration_connections_update failed for organization abc...

Provider/internal errors may be logged safely server-side while the UI receives a controlled message.

---

## Rate limiting and abuse prevention

Internet-facing and high-cost operations should define abuse controls appropriate to risk.

Candidates include:

- sign-in;
- password recovery;
- email proof;
- public forms;
- booking;
- proposal/portal access;
- message/call initiation;
- AI requests;
- imports;
- provider operations.

Rate limiting is not a replacement for authorization.

---

## Security verification

Security-sensitive work is not verified by source review alone.

Use the appropriate proof.

### Unit/domain tests

Prove deterministic validation and security-state classification.

### Database/integration tests

Prove:

- RLS;
- grants;
- tenant isolation;
- cross-tenant refusal;
- constraints;
- machine-role limits.

Use real PostgreSQL/RLS for policies whose behavior depends on the database.

### API/provider tests

Prove:

- signature/authentication;
- idempotency;
- malformed payload refusal;
- replay/out-of-order handling where applicable.

### Browser/E2E tests

Prove:

- authentication journeys;
- unauthorized navigation behavior;
- Account security flows;
- public/anonymous boundaries;
- permissions reflected correctly in UI.

---

## Security review checklist

Before shipping a new capability, answer:

1. Who are the possible actors?
2. How is each actor authenticated?
3. Which scope does the operation target?
4. Which capability/permission is required?
5. Is Organization entitlement also required?
6. Which data may be read?
7. Which data may be changed?
8. What prevents cross-tenant references?
9. Does the browser supply any fact that should instead be resolved server-side?
10. Does the flow cross a provider/webhook/OAuth/file/AI trust boundary?
11. Is replay/idempotency relevant?
12. Are secrets involved?
13. What is logged?
14. Which security events need audit evidence?
15. What test proves the enforcement, not merely the UI?

If these answers are unclear, the security model is not complete.

---

## Security anti-patterns

Do not introduce:

- authorization based on hidden buttons;
- tenant isolation based only on `.eq('organization_id', routeId)` in application code;
- service-role clients in ordinary product runtime;
- Platform authority inferred from GildOps Membership;
- user-editable metadata used for permission decisions;
- arbitrary redirect URLs in auth flows;
- implicit or unauthorized plaintext secret readback (explicit provider-account Reveal follows ADR-059);
- one machine role with broad unrelated grants;
- provider payload fields accepted as authoritative ownership without reconciliation;
- duplicated local session tables when the identity provider already owns sessions;
- anonymous users treated as operator accounts;
- AI tools with direct unrestricted database access;
- integration tokens in browser-visible environment variables;
- detailed authentication errors that enumerate accounts;
- “MFA enabled” UI without assurance enforcement;
- security comments that contradict the actual RLS/grants.

---

## Global Home authorization

Global Home uses the signed-in actor's tenant client and resolves optional sources from canonical feature availability and capabilities before querying them. Finance aggregates require `report.read` and supported Finance availability; Support requires its workspace read capability; private operator Agent metadata retains actor RLS. Shared activity excludes private notes, prompts, answers, message content and transcripts. The Studio metadata RPC reuses the existing tenant manager guard rather than granting direct revision reads. Financial totals invoke the canonical report's database capability check and RLS. Local personalization is scoped to actor and Organization; it cannot alter read authorization. Source failures disclose unavailable status, not substituted zero totals. All creation and resolution paths retain owning domain checks.

## Document boundaries

This document owns:

- identity classes;
- authentication requirements;
- authorization model;
- session security;
- tenant isolation;
- Platform authority;
- machine identities;
- secret handling;
- public/external trust boundaries;
- webhook/OAuth security;
- AI/automation security;
- security verification principles.

It does not own:

- exact database DDL;
- provider setup steps;
- environment-variable inventories;
- UI composition;
- roadmap status;
- incident runbooks.

Those belong to the respective canonical documents.

## Support authorization

Support requires `support.read`; `support.case.create`, `support.case.update`, `support.case.assign`, `support.case.resolve` and `support.configure` independently authorize commands. Creating with a queue or owner additionally requires assignment authority. Resolution authority covers resolve, close and explicit reopen; update alone cannot change those states. Configuration authority covers queues and elapsed service levels. Founding roles receive the registry capabilities; a forward migration grants them to existing organization managers.

All Support tables force tenant RLS and deny direct authenticated writes. Commands require a signed-in member, read authority and the command-specific capability, use a pinned search path, and validate same-organization references through composite keys. Case history and internal notes use a dedicated read-protected append-only store because the general tenant event feed is broader. No public/customer-portal projection exposes these records. Linking creates only an association and grants no authority over the linked domain's lifecycle or messages.

## Marketing authorization

Marketing uses `marketing.read` to inspect campaigns, dynamic audiences, acquisition inquiries and aggregates; `marketing.manage` additionally permits campaign/audience edits and inquiry review. Manage includes read behavior. Founding roles receive both through the capability registry; existing organization managers receive them through a forward migration. These are actor authorities, not a separately sellable Marketing entitlement. Organization service access remains enforced by operational routes and actions.

Marketing tables have tenant RLS and authenticated SELECT grants only. Capability-checked RPCs own writes and sensitive submission inspection. CRM creation additionally requires `customer.create` and calls canonical `create_customer`; Marketing management grants no message delivery or CRM stage authority. Public acquisition resolves the tenant from the canonical Form public key, validates an opaque Campaign/Form token in that same tenant, publication and campaign state, and bounds/allowlists UTM fields. Browser-supplied organization IDs are never accepted by public acquisition. Request retries and CRM handoffs are transactionally idempotent. Raw answers stay in Studio and are excluded from tables, event payloads and logs.

## Configuration review and launch

Proposal mutations bind both proposal ID and organization ID, including when an actor administers
multiple organizations. Application atomically changes a draft to `applying` before any configuration
write; racing requests cannot both execute the sequence. RLS requires `configuration.propose` for the
claim and outcome updates. A database trigger freezes the claimed document and refuses replay or
discard. Each operational write still requires its existing domain capability. Historical terminal
outcomes remain immutable and interrupted claims are inspected rather than automatically retried.

Untrusted proposal structure is validated before document persistence and canonical application;
individual feature activations are checked for actual catalogue availability and entitlement.
Feature enablement explicitly checks `feature.manage` even when no activation override exists,
because an unauthorized RLS DELETE may return no rows without an error. Database launch blockers
consume canonical entitlement/activation and refuse direct launch past required domain setup.
Connection projections do not send raw provider diagnostics to the browser.

### Customer service disclosure authorization

`service_disclosures`, `service_disclosure_revisions` and `service_disclosure_deliverables` force RLS.
Authenticated actors have internal seller-membership SELECT only; direct mutations are denied.
Composite keys bind Organization, Customer, Engagement, Disclosure, revision and typed deliverable.
Version-checked save/publish/withdraw commands require live seller `customer.update`; platform staff
alone is insufficient. Approval snapshots are immutable, including at the database trigger boundary.
Draft saving and approval are independent operations. Customer Portal identities cannot read drafts,
history, accepted terms, reference IDs, tenant configuration or staff attribution.

The narrow `portal_service_disclosures` RPC uses current PortalContext, activation, entitlement,
published navigation/module exposure, customer ownership and an explicit approved revision. Its
closed projection returns at most 100 records with at most 20 deliverable presentations each. Detail
IDs never override customer scope. No private tenant content is read to construct the live response.
Publication requires independent current artifact authority and an active relationship; URLs are
server-derived HTTPS public destinations with no query strings, fragments, tokens or credentials.
The live response rechecks public hostname association. Termination suppresses tenant presentations;
seller-approved summary history remains an explicit communication, never a tenant access grant.
Internal previews use the operator's existing scope and never mint a customer session.

### Customer service review authorization

`service_reviews` forces RLS, denies direct client writes and permits seller `customer.update` reads only. Release/withdraw commands require the same live capability and complete customer/engagement tuple. Release pins the current approved revision and an optional member of its approved deliverable set. Neither platform authority alone nor a receiving-tenant Membership grants seller review authority.

`portal_service_reviews` and `respond_service_review` derive Organization/Customer from current PortalContext; supplied review/disclosure IDs never override it. Every read/response rechecks published Services navigation, Portal activation/entitlement and live invitation/session validity. Server actions separately re-resolve request hostname against PortalContext using the existing separate Portal cookie. Responses require the pending request version and still-current approved revision. Ended relationships make tenant review material unavailable. Row locking and immutable final decisions prevent replay, double-click Cases and conflicting concurrent finals. Narrow parameters accept no owner, priority, queue, SLA, tenant ID or deployment instruction.

Support intake is a private non-callable helper invoked only after authorized review response validation. It creates the canonical same-seller/same-customer Case with server-chosen normal priority and no assignment/queue. `support_service_review` independently requires `support.read` and exposes source prose only to authorized Support staff; no Portal projection exposes private Case history. Review event payloads omit prose. Approval conveys no signature authority, tenant Membership, artifact mutation or deployment authorization.

### Studio Portal publication and hostname authorization

Portal draft/history reads require Organization membership and `organization.manage`; direct table writes are denied. Version-checked commands require independent management, and publication additionally requires current entitlement/activation and the reviewed draft. The no-argument published projection derives identity from live PortalContext. Revocation, expiry, unpublishing and disabled activation/entitlement fail closed. Form submissions and payment initiation also check published navigation/module exposure before delegating to canonical customer/placement/revision/payment authority. No service-role client is used by runtime or editor. Every one of these checks uses `app.feature_operational` (ADR-079).

Hosted Portal exchanges validate the verified hostname organization before binding; hosted pages and actions freshly resolve hostname/context agreement, without relying on the routing cache. Only verified custom Portal or the organization's managed origin can serve it; custom Website, foreign, unverified, released and unknown hosts fail closed. Application hosts come from deployment configuration. Exchanges remain same-origin, with host-only HttpOnly `gold-portal` cookies scoped to `/portal`, separate from operator/proposal/public Form sessions. Portal responses are private/no-store, no-referrer and noindex. Services use the independent CRM disclosure approval boundary; typed deliverables still require independent tenant management and an active Client/Tenant relationship.

## Inbound voice and external receptionist trust

Inbound ingress verifies the carrier signature and configured account before persistence. The narrow voice machine role can resolve only a call-bound organization snapshot and cursor; it has no tenant-table reads. Business profile choices never confer access. Voice-agent sessions use a pinned Platform credential in the API runtime; signed raw-body callbacks expire after five minutes and must match organization, call and external session identity. Only the configured route human fallback is eligible for transfer; arbitrary dial strings and arbitrary tenant context are unavailable. Carrier transfer effects are claimed once and remain uncertain until carrier evidence; duplicate requests cannot repeat them. Administration still requires configured operating Membership and exact live platform authority.

## Administrative diagnostic execution

Administrative application checks require a nonanonymous human caller with current `platform.providers` and Membership in the configured operating Organization; a supplied account, Organization or Agent context cannot widen scope. `provider_check_actor` proves that boundary before reads and adapter execution. `record_provider_check`, granted only to `provider_operator`, rechecks the originating person's authority and operating Membership before retaining a completed result. Signed-in people, anonymous callers, `automation_runner` and Connection machine roles cannot append check results directly. Account read models and result projections exclude credentials and Vault references.

Agent tools run through the existing registry and loop, under the caller's identity, not an identity chosen by the model. A configured agent needs explicit published diagnostic tool grants as well as the effective caller's current platform authority; editing those grants also requires the existing agent-management authority and current operating platform scope. Built-in Operator Copilot admits these tools only in Administration context for that same current platform actor. Preview and public runtimes receive no administrative tools. Every execution rechecks authorization after admission. A recommendation is not permission to execute a corrective mutation. ADR-059 Reveal remains separately human-initiated and audited, never available to agents or automation.

Neither the scheduler's `automation_runner` identity nor `ExecutionContext.for_automation` rule/Connection grants hold platform permission or operating Membership, and no session is impersonated. Scheduled checks run only under a platform machine delegation:

## Platform machine delegation

A scheduled provider check runs with no person present (ADR-061). It never borrows a person's session or token, and neither the scheduler (`automation_runner`), an automation rule's Connection grants (`ExecutionContext.for_automation`) nor the provider runtime's own credential is authority.

Its authority is a delegation in `platform_machine_delegations`: one operating Organization, one provider account, the observational operations it may run (`verify`, `reconcile`), its interval, who delegated it, and whether it is paused or revoked. Delegating, changing, pausing, resuming, revoking and listing require a nonanonymous caller with live `platform.providers` and Membership in the configured operating Organization (`provider_check_actor`); each change is an event on the account. Scope is fixed once delegated. The table has no policy or privilege for people; only these commands read or write it.

The delegation holds no permission of its own. At the scheduler's claim, at each operation's execution context and again when evidence is recorded, the database decides whether it may run: active and not revoked, the operation delegated, the operating Organization unchanged, and its delegator still holding `platform.providers`, operating Membership and a nonanonymous account. A refused run is recorded as refused and reaches no carrier. Pausing stops future runs without withdrawing authority from a claimed one; revocation and loss of the delegator's authority withdraw it. The claim, execution context and recorder are granted only to the provider runtime (`provider_operator`); `automation_runner`, people and anonymous callers have none of them.

The execution context returns account metadata and organization standings, never a credential. The provider runtime reads the credential itself to reach the carrier, exactly as for a person's check. Scheduled evidence names the automation actor, the trigger `schedule`, the delegation and its delegator. Reconciliation states observed by a delegation are applied only to bindings under its account. No repair, provisioning, purchase, closure, release or Reveal can be delegated, and no model runs.
