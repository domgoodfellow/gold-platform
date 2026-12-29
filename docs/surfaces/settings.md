# Settings and Setup surfaces

Workspace and feature surface specifications. System-wide rules, including **Core rules**, are in [docs/ui-system.md](../ui-system.md). Before changing a surface here, check `docs/decisions/` for ADRs that name it.

## Settings → Features

Settings → Features is operational settings, grouped by product: only features this business can use (on, needing setup, or disabled) as compact rows with their Open, Set up and enable/disable actions. Every status comes from one classification, `featureOperationalState` (`lib/domain/catalogue/feature-operational-state.ts`), which Platform's organization screen also reads. Planned or partly built features are never listed, labelled Included or offered for activation, and the server refuses to switch them on or off; development status belongs to staff catalogue surfaces, which keep the Planned and Partial distinction. What the plan does not include is not listed either: one line counts it and links to Plan & usage, where purchasable upgrades belong. Status filters with counts and search narrow the list in place. A setup reason shared by several products is said once for the page with the features it affects; one product's own reason is said once for that product.

## Settings UI

Settings reinforces ownership through its grouping, not through a landing page. See A5 and A6 in [docs/ui-system.md](../ui-system.md#a5--settings-context).

Every group on a Settings page is a shared card: `CardSection` (`components/surfaces/card.tsx`) for a titled group, or `Card` directly where the heading row carries more than a title and actions. A Settings page does not use the ruled `Section` or a hand-built bordered box for a group, because only the shared card receives the Appearance preset, shape and density. Collection pages (Members, Invitations, Roles, Secrets & keys) show their table directly on the page. A notice uses the shared `Alert`; a search and filter row uses the shared `Toolbar`.

### Organization → General

General is the business profile, one form with four sections: business identity (name, optional legal name, optional industry), primary business address, business contact, and Regional settings (time zone and trading currency). The same form is rendered in Setup and writes through the same action. Regional settings always shows the stored time zone and currency when editing, including when no country is set; a country only offers a suggestion, and a stored currency is never replaced by one. Customer payments (`settings/payments`: trading currency read-only with a link to General, manual recording, card collection) is a separate Settings page. How the business looks, its words and its public profile are Studio's (ADR-081).

The address is private to members (`organization_identity`) and is never copied to the public profile; publishing an address is the public profile's own field. A location change proposes a time zone and currency and applies neither until the person accepts it.

Organization setup uses an adaptive step navigation, a focused current-step panel and observed
readiness/launch support panel. Desktop supports three columns, tablet stacks readiness below the
current task, and phone uses contained horizontally scrollable step navigation. Continue changes the
step URL only; completion is always derived from saved domain records. Review lists required,
recommended and optional areas and offers only authorized owning destinations.

Proposal review is a dedicated workbench with independent operations, finance, people, data,
automation, presence and feature views. Switching views retains edits. Save and Apply are separate;
unsaved changes disable Apply and protect browser unload. Apply and launch use deliberate confirmation
dialogs. A failed application reports partial state; an interrupted application asks for inspection
before any new remainder draft. Roles use a scrolling capability body with a fixed action footer.

Organization Settings does not contain:

- Team/Members;
- personal Profile;
- Connections;
- Plan & usage;
- workspace-owned configuration (work types, working hours, price book, stages, call routing, agents, automation workflows, website).

---

### Account

Account is person-owned.

Its local navigation should use the same shared sibling-view grammar as other scope navigation.

Do not maintain a one-off tab implementation solely for Account.

A change that is sensitive or rare opens from a row that shows what is set and a Change button; an ordinary field stays open on its page. Sign-in email (Profile) sends a code to the current address, then takes the new one. Password (Security & sign-in) asks for a code only where the sign-in is too old for the change to go through (`identity.password_code_required`), keeping what was typed. The public booking address (Domains) warns which links stop working. Language, time zone and country are pickers, never typed codes.

Display holds theme, density and motion, saved as chosen, then Sidebar navigation. A person has no style, shape or background of their own (ADR-081).

---

### Access

Access owns three Settings destinations in the sidebar's People group. Invitations is Members' second view, at its own address, with the number waiting in its label.

```text
Members               settings/access/members
  Invitations         settings/access/invitations
Roles & permissions   settings/access/roles
Access history        settings/access/history
```

“Team” may appear in descriptive copy if useful, but **Access** is the scope owner. All are offered to a member who holds `role.manage`.

A member can only give permissions they hold themselves (docs/security.md). The role page therefore prevents adding a permission the person editing does not hold and says so in one line; existing permissions may still be removed. Members disables roles that hold more than the manager does; Add member offers only roles within reach. The database refuses the rest whatever the screen shows.

A new role may start from a role suggested for this kind of business. Suggestions come only from the published industry templates (`listRoleSuggestions`): the template the business started from, and any whose name or category is the industry given in General. They are listed first under Start from, named with the template they come from, and fill the name when it is empty. A business with no matching template sees only the general starting points. Nothing is created until the owner saves.

Access history is read-only: when, who, and what changed, for roles, members' roles and invitations, newest first, with Older changes and Newer changes links to browse the full history. Renewing an invitation requires the same permissions as sending a new one; revocation remains available to role managers. It reads the business's event log (`listAccessChanges`) and shows sentences, never event codes.

Members: a manager changes one person's role in the row. Choosing a role only proposes it; the change is made from a confirmation that names the person and both roles, and a toast confirms it. A refusal (for example leaving nobody able to manage roles) returns the row to the stored role and says why.

Members lists current members (active and suspended) and then removed ones. A suspended member is marked Suspended; a removed one shows Removed with the date and no role or actions (adding or inviting them again brings back the same membership). A manager suspends, restores or removes anyone but themselves whose role's permissions they hold; for anyone else the row says the role is out of reach. Suspend and Remove are confirmed with what still names the person (open conversations, cases, tasks and opportunities, campaigns, call routes, scheduling resources) how many phone numbers are released from them and how many website conversations they claimed go back to Human requested; Restore names the role they return to. A toast confirms the change and a refusal is shown on the row. Pickers and owner lists elsewhere offer active members only; names on existing records stay. Role counts and a role's member list include suspended members, who still hold the role.

Roles & permissions: the list shows each role's name, how many members hold it and its permission count. A role is created (`roles/new`) and edited (`roles/[roleId]`) on its own page, not in a drawer. The page has the role's name, its permissions grouped by area with search, a count per group and Select all, the members who hold it, and Delete role. Sensitive permissions (`SENSITIVE_CAPABILITIES` in `lib/domain/tenancy/capabilities.ts`) are marked in words. Before saving an edit, the page says how many permissions the save adds and removes and for how many people. Unsaved changes are protected when leaving; a save is confirmed by a toast. A new role may start from a template, which only fills the checklist.

A role can be deleted only when no member holds it and no open invitation names it (`public.delete_role`). The page offers Delete only for a role nobody holds, behind a confirmation; otherwise it says how many people must be moved first.

---

### Connections

Connections owns external-system relationships: accounts the business itself has connected or authorised, and the credentials it has given GildOps to use. The services GildOps runs for every business (its calling, email and AI accounts, their credentials, provisioning and health) are administered only in Platform and appear nowhere in organization Settings (ADR-016). What a business was given from them, such as its phone number or sending domain, is set up in the feature that uses it. A test (`settings-route-contract.test.ts`) fails if organization Settings imports provider-administration code.

Connections, MCP servers (`settings/mcp`) and Secrets & keys (`settings/secrets`) are three Settings destinations, each its own entry in the sidebar's System group, with no tab strip joining them. Signing in to an outside app, registering a server for agents and storing a private value are different jobs: Connections and MCP servers need `integration.manage` and the Connections module, Secrets & keys needs `secret.manage` and no module. An MCP server is still a Connection underneath (docs/integrations.md). The old address `settings/connections/mcp` redirects to MCP servers. The header's Connections shortcut is offered only to someone who can use Connections.

A connection's own page has its status in the header, beside Check connection, Reconnect (only while it is not active and can be reconnected) and Disconnect. Its body is:

- **Overview**: the account it signed in as, with the connector's compact mark, and when it was connected and last verified, in the business's time zone.
- **Access**: one row per application the account granted a permission in or where something was found, never every application in the catalogue. Each row lists its permissions in words, marks an application GildOps only partly supports or has planned with the shared Partial or Planned badge, and links its count of resources to the inventory filtered to it. The exact scopes are in a closed Technical scopes disclosure.
- **Resources**: everything the last listing found, searchable by name, filtered by application (with each application's mark and count) and by type where an application has more than one, then paged 25 at a time, all held in the address. Types read in plain words (Calendar, Drive folder, Spreadsheet), an item shows the folder it sits in when that folder was found too, and each name opens its Library source page, where synchronization is set. The assistant's access stays a per-resource switch.

Feedback follows the Core rules. A new connection is announced once in a toast and its flag is removed from the address, so a refresh does not repeat it. Every successful check confirms in a toast, a second one in a row included. A check whose sign-in failed, or whose sign-in worked but whose listing failed, is an alert in the body that stays until a later check resolves it; a failed listing is never reported as a refresh. Granting or withdrawing the assistant's access confirms in a toast; a refusal stays beside the switch.


## Configuration roots and General Settings

`CONFIG_TARGETS` and `WORKSPACE_CONFIGURE` retain canonical configuration ownership and authorization. Relevant operational pages link to their configuration roots; entering a workspace shows its own eligible destinations and Configuration, with Home returning to the organization-level directory. Configuration has no landing pages; the sidebar group and the Home's Configure control list its concerns directly.
General Settings is one form, saved once, whose Business identity, Primary business address,
Business contact and Regional settings groups are separate shared cards beneath the existing Settings sidebar; it has no
section navigation. Settings groups use shared surfaces so Appearance shape, density and
elevation reach them. Resolved links use
text labels, hover, selected and focus roles without a repeated generic icon. Page loading uses the
existing organization boundary; missing or unauthorized concerns resolve to not-found before data
reads. No empty configuration root is offered. `WorkspaceConfigure` remains a shortcut to each root.

## Email sending

Email sending follows the order setup must happen in: a domain registered, its DNS records published and verified, a sender address at a verified domain, that address made the default, and a test email. The first card names only the next step (`emailSetupStep`). Sender addresses appear once a domain is verified or an address already exists; Where replies go and Send a test email appear once there is a default sender (the test list also while earlier tests exist).

Sending domains is one card: each domain shows its name, status badge, one sentence of state with when the provider last answered (or when it was verified), and its actions — Check verification (Start setup for a domain the provider has never been asked about; none once verified), Apply and verify only when the business's own connected DNS can publish the records, and Remove as a quiet control behind a confirmation. A domain that still needs records shows them beneath it under DNS records with one instruction: each record's type, the provider's purpose word, its status (Verified, Not found or Pending), and its host and value stacked under their labels with a Copy control, so a long DKIM value never pushes a control off screen. Add another domain stays available beneath the list; with no domain, the card asks for the first one directly. What verifying does (it authorizes sending; it creates no mailbox) is an info popover on the card.

Check verification reports what the provider said, beside the domain: verified; verification requested and still pending, with how many of the records are not yet verified; records not found; sending from own domains unavailable; or the provider's error. Only a verified answer is also confirmed in a toast. A check that went through never reads as success while the domain is pending.

