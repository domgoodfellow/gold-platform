# Application shell and navigation surfaces

Workspace and feature surface specifications. System-wide rules, including **Core rules**, are in [docs/ui-system.md](../ui-system.md). Before changing a surface here, check `docs/decisions/` for ADRs that name it.

## Sidebar destinations and configuration, by workspace

- **Marketing:** Campaigns, Audiences, Leads and Performance (`marketing.read` or `marketing.manage`; changes still need `marketing.manage`).
- **AI:** Agents, Where agents answer and Tools (`organization.manage` and the agent tools feature; operating destinations, not a Configuration branch), then Evaluations and Interactions (the person's own agent runs), for any member. AI has no Configuration row or Configure landing, and `ai/configuration` is retired. Knowledge belongs to Library: `ai/knowledge` redirects to Library → Knowledge, and each agent's own Knowledge section assigns sources to it (ADR-064).
- **Finance:** Catalog & Pricing (the operating price book; `price.manage`, `work_item.price` or `organization.manage`), Subscriptions (`subscription.read`), Quotes, Invoices, Payments, Costs and Economics (`cost.read`) and Financial reports (`report.read`), each behind the billing module; Subscriptions, Costs and Economics also need the operator Product's features, which only GildOps' own plan includes. Finance has no Configuration row, Configure control or configuration landing: trading currency belongs to Organization Settings → General (Regional settings) and payment collection to Organization Settings → Customer payments (`settings/payments`, whose card section keeps the `#getting-paid` anchor), and Finance shows no platform link.
- **Communications:** Numbers and Configuration stay under Configure.
- **Work:** Dashboard, Work items, Schedule, Resources, Locations and Equipment & Assets as eligible. Work has no Configuration row: Work types & workflow open from Work items and Scheduling & hours from Schedule (each page's Configure control), and that page stays selected while its editor is open. `field/configuration` still redirects to the first editor the member may open.

## Administration implementation inventory

All paths below are relative to `/organizations/{goldId}/administration`. `goldId` is the configured
operating organization; `targetOrganizationId` is the separately administered business. The route
tree currently has 27 working page files plus one catch-all not-found page. This inventory describes
the current implementation; it does not grant access or supersede accepted ownership decisions.

| Surface and paths | Views and operations | Implementation and data owners |
| --- | --- | --- |
| Root (`/`) | Common Dashboard for all authorized platform operators; independently authorized health/provider metrics, findings and recent provider operations | `features/administration/platform-overview.tsx`, `application/administration/platform-overview.ts`, `platform_health_summary` and `provider_operational_overview`; health and provider aggregates/history retain independent permissions |
| Organizations (`organizations`, `organizations/{targetOrganizationId}`) | Portfolio search, provisioning dialog, identity/lifecycle/support, links to the CRM customer and Finance subscription | `features/administration/organizations/`, tenancy/provisioning domains; organizations, memberships, support sessions, client–tenant relationships |
| Organization operational pages (`organizations/{targetOrganizationId}/{providers,integrations,usage,failures}`) | Provider binding/resources and numbers; Connection diagnostics; metered units; scoped failures | Provider domains, integration connections, usage and failure projections; target scope is always distinct from shell scope |
| Starting templates (`templates`) | Templates new owners may start from: Rename (drawer), Publish/Unpublish; saved from an organization record's Save as template | `features/administration/templates/`, configuration proposals domain; `industry_templates`; `platform.catalogue` |
| Developer → Products (`developer/products`, `developer/products/modules`, `developer/products/line-items`, `developer/products/line-items/{productKey}`, `developer/products/{familyKey}`) | Product registry table with one view strip (Products, Modules, Legacy line items); product record with Edit product, Edit module and per-feature Inspect drawers; legacy line-item metadata; Plans links to Finance for members who price | `features/administration/catalog/`, catalogue domain; `platform_catalog_*`, legacy `platform_products`; `platform.developer` (ADR-062) |
| Developer → Meters (`developer/meters`) | Meter definitions, writers, allowances metering against each, observed usage | Commercial catalogue domain; `platform_meters`, `platform_plan_quotas`; `platform.developer` |
| Developer → Connectors (`developer/connectors`, `developer/connectors/new`, `developer/connectors/{connectorKey}`) | Connector list with adapter/OAuth-client readiness; create; details, logo, apps (add, Edit drawer, confirmed Remove) and the features each app supports (Add, Remove) | `features/administration/integrations/`, integration catalogue domain; `platform_connectors`, connector apps and app-feature mappings; never tenant OAuth values; `platform.developer` |
| Providers (`providers`, `providers/{providerKey}`, `providers/{providerKey}/configure`) | Provider list; generic Overview/Services views and all-account metadata table; Configure drawer and full account settings with shared account form, verification/default/status and explicit masked Reveal | `features/administration/providers/`, provider account/service domains; `platform_providers`, `platform_provider_accounts`, Vault references, runtime assignments |
| Twilio (`providers/twilio`, `providers/twilio/configure`, `providers/twilio/subaccounts/{subaccountSid}`, `providers/twilio/subaccounts/resolve`) | Dashboard (account readiness, scheduled check), Accounts (shared accounts table), Subaccounts, Resources and Organizations tabs; account edit drawer (also opened from an account row)/full page; remote inventory/reconciliation; subaccount rename/suspend/reactivate/close; duplicate resolution; number search/purchase/register/configure/release | `twilio-provider-screen`, `TwilioConfiguration`, subaccount screens; `application/administration/{twilio-provider,telephony-duplicates}`, provider domain and API adapters; account → organization binding → resource; generated secrets in Vault |
| AI Runtime (`ai-runtime`) | Runtime assignment workbench, assignment drawer and recent admitted-session state | `features/administration/ai-runtime/`, AI runtime domain and API; capability assignments, provider services/accounts, runtime session projections |
| Reliability (`failures`, `billing-deliveries`) | Operational/provider failures and billing-webhook delivery health | Failure and billing-delivery projections; billing delivery is operational evidence, not a second billing ledger |

Navigation comes from `lib/navigation/administration.ts`; the existing organization shell projects it for
desktop, rail and phone. `lib/route/page-location.ts` owns page identity, ancestors and contextual
record views. Shared composition owners are `AppPage`, `WorkspaceHome`, `PageHeader`, `ViewNav`,
`Section`, `DefinitionList`, `DataTable`, `WidgetGrid`, `ConfigureRegistrar` and the shared drawer/dialog
primitives. Platform actions compose canonical domains; live provider operations execute in `apps/api`.

Administration uses the same workspace identity row as the other entered workspaces, with its
shield icon beside its label, and the same Dashboard icon, row spacing and sidebar collapse rules.
Platform authority is serialized alongside tenant location access so breadcrumbs also withhold
links to administrative pages the operator cannot open.

Consolidation findings for the ordered Administration workstream:

- The root is the common Dashboard. Limited staff see only authorized operational projections without querying health; summary links independently require the destination permission.
- Navigation, provider collections and organization-level tabs use Providers consistently. Connector registrations and platform provider accounts retain distinct authority, even where they concern the same company.
- Twilio's organization tab and the organization's Providers page project the same bindings from different entry contexts. They must share operations and state, not introduce another account store.
- Resource tables format telephone numbers with `formatPhoneForDisplay()`, mask opaque resource and credential identifiers, and use the shared Copy control for deliberate access to full public identifiers. API key identity is distinct from its protected secret. Ordinary resource presentation allowlists identity, recorded status and a validated number; arbitrary configuration and Vault references are excluded. Generated credential secrets are never disclosed by resource views. Recorded resource status is read-only here; provider-specific lifecycle operations own changes, rather than a generic local status selector.
- Twilio's drawer and full settings route share `TwilioConfiguration`; the generic drawer and full settings route share `ProviderConfiguration`. TwilioConfiguration delegates to ProviderConfiguration. Both use the same credential Reveal, verification, default and account-disable controls. Small account creation uses the shared guarded dialog; full settings links remain.
- `developer/products/line-items` is the older line-item model, labelled Legacy line items; `developer/products` is the product/module/feature registry. They are different stored concepts, not interchangeable product authorities. The retired `catalog/**` and `integrations/**` addresses redirect to the same record under Developer (`next.config.ts`).
- Group headings have no separate route. Infrastructure and Developer open their first authorized real collection. Reliability opens Failures.
- Administration's entry always names its root Dashboard (Overview in the continuous layout, ADR-064), so it cannot relabel a provider breadcrumb as Administration. Breadcrumbs omit registry group headings that have no page; the sidebar retains the groups.
- Retired `/platform` and Administration financial routes are absent from the current route tree. Old generated build artifacts still mention them; those artifacts are not live routes. Prices, subscriptions, supplier costs and economics remain Finance-owned (ADR-057).
- The current ordered workstream and product slices preserve ADR-057: commercial authority stays in Finance and tenant Connections remain separate from provider infrastructure.
- `SubaccountKindBadge` and `CarrierStatus` are private helpers in `subaccounts.tsx`; the superseded Twilio account-status action was removed after its callers adopted the shared control.
- Twilio's Accounts tab uses the shared `ProviderAccountsTable`. An account row's Edit account opens the page's settings drawer for that account (`?account={id}&configure=1`, cleared from the address once opened); Full settings stays in the drawer. Provider states are shown in words from `features/administration/providers/labels.ts`, never as stored codes. Organization tables show a calling account's provisioning state and its last comparison with Twilio as separate columns; reconciliation summaries count drift and unusable calling accounts separately. Recent operations follows each tab's own content and names the person, the person an Agent worked for, or the scheduled check and its delegator.
- The Twilio Dashboard's Scheduled check section (ADR-061) shows the selected account's check: state, checks, interval, next and last run, delegator; Set up and Change use focused dialogs, Run now and Pause/Resume give toast feedback, Revoke uses the shared confirmation.

## Navigation layouts

The unified layout (ADR-056, product contract in `docs/product.md` → *Workspace navigation*) is composed by `unifiedNavigation` (`lib/navigation/unified-layout.ts`) from the shell's authorized sections and rendered by `OrgNav` with `layout="unified"`. Operations: CRM, Communications, Marketing, Support, Work, Finance, each a group whose heading opens its Dashboard; then, below a rule, Automations and AI as groups of the same kind, Studio, Settings and, for staff, Administration. Studio addresses enter Studio's context (Overview, Experiences, Settings); AI and Automations addresses open their own group in the shared sidebar. `workspaceSwitcher` (`lib/navigation/workspace-switcher.ts`) lists the projection's workspace rows for both layouts, so the heading menu, the rail and the phone's Workspaces group offer the same workspaces, names, order and Dashboards whichever layout draws (ADR-063 point 8). `/organizations/{goldId}/administration` stays the Administration context. Row keys inside a group are prefixed with the group's key so one selected row never marks another group's Dashboard or Settings.

Which layout draws is the person's own (ADR-063). `OrganizationShell` reads the account's appearance and `navigation_layout` in one query (`getAccountPreferences`) and resolves `readNavigationPreference`: the browser override cookie `gildops_navigation_{digest}` (httpOnly, one year, the digest a SHA-256 prefix of the account id), then the account default, then the application default: `contextual`, or `continuous` on the preview branch (ADR-064, Proposed). A locked business draws the default. `saveNavigationAction` (`features/account/navigation-actions.ts`) is the one writer of both; it writes only what it is given and never an appearance column. Both are chosen only in Settings › Display › *Sidebar navigation* (ADR-068, `features/account/navigation-settings.tsx`): *Default navigation*, radio cards with samples, offers the storable layouts and the application default (an account with nothing stored shows the application default as chosen, and choosing it clears the stored default), and *This browser* offers *Use account default* (which deletes the override cookie) or any layout. *When the sidebar is closed* chooses what closing it leaves in this browser, in every layout (cookie `sidebar_closed`, read on the server like `sidebar_state`): *Keep its icons* (the rail) or *Hide it completely*, where the page takes the full width at desktop and tablet, the sidebar is `inert`, focus inside it moves to the header control, and that control or Ctrl/⌘+B brings it back. A collapse held for a wide drawer still keeps the rail. Saving refreshes the current route. The account menu holds no navigation choice; it opens Settings. The layouts are named *One workspace at a time* (`contextual`), *Keep workspaces visible* (`unified`) and *All destinations* (`continuous`); stored values are unchanged.

GildOps staff with the interface-design platform permission (`INTERFACE_DESIGN_CAPABILITY` in `lib/interface-design.ts`) compare layouts at Administration → Developer → Navigation design (`/administration/developer/navigation`, ADR-064); the former `studio/interface/navigation` redirects there after the same guard. The page draws all three layouts with the real `OrgNav` over the shell's projection at a simulated address: Compare, *One workspace at a time*, *Keep workspaces visible* or *All destinations*; Desktop, Rail or Phone (the phone width renders in an isolated viewport so the sidebar's own phone breakpoints apply); an Address chooser listing every address the projection offers; and links inside a preview move the simulated address instead of leaving the page. Each layout not in use offers Use in this browser, which sets it as this browser's override through `saveNavigationAction`, the same setting Settings writes. The page refuses everybody else (not-found) through the Platform guard. Neither layout changes what a person may open.

**Continuous layout (ADR-064, Proposed; preview branch only, pending visual approval).** `continuousNavigation` (`lib/navigation/continuous-layout.ts`) arranges the same authorized projection and `OrgNav` draws it with `layout="continuous"` (*All destinations*). The primary rows come first, with the organization's landing named Dashboard, then Search, Calendar and Library. Every workspace follows in the projection's order as a heading over its pages: CRM, Communications, Marketing, Support, Work, Finance, Automations, AI, Studio. A heading (an `h2` naming its group) is the link to the workspace's Dashboard and is selected while that is open; it is never a disclosure, and is a plain label only where the person has no Dashboard there (ADR-081). It is the sidebar's `section` label: 12px semibold in the accent's text role (`--accent-text`, the foreground where a business has chosen no colour), aligned with the rows' icons, with the density's page gap above it and no icon or chevron; it is 32px tall (44px on a phone) and hovers like a row. A selected row takes the accent selection (`SidebarMenuButton selection="accent"`): one faint tint of the accent, a step stronger in dark and kept under the pointer, with a semibold label and, on the rail, a heavier glyph, so selection is never colour alone; rows in this list hover a step lighter than that tint. Every glyph comes from the one icon map, `components/navigation/navigation-icons.ts`, shared by the rail, the phone Menu and the Dashboard cards; destinations on screen together never share a glyph, apart from the exceptions listed beside the map (`tests/unit/navigation-icons.test.ts`). A workspace's Dashboard has no second row when expanded; on the rail, where the heading has no room, the group's first glyph is its Dashboard. Its landing page (`/crm`, `/comms`, `/finance`…) is a *Dashboard detail view* of the organization Dashboard, and while one is open that workspace's heading is selected. `resolveLocation` reads the layout (`LocationNavigation.layout`): a landing's location is `Dashboard › CRM` (Dashboard links to Home, the heading and current page are the workspace's name, Up goes to Home; this point is accepted, 2026-12-22, while the rest of the layout stays a preview), and an operating page's workspace crumb (`CRM › Contacts`) links to that detail view, never to a workspace context. The phone page menu names the workspace as a heading that links to the detail view, offers no second row named Dashboard and no workspace switching, since the sidebar already shows every workspace. `/home?view={workspace}` (a workspace key, or `work`) opens that detail view when the person's own projection offers its landing (`lib/application/home/dashboard-view.ts`); an unknown, unavailable or configuration-only view leaves them on the Dashboard. Workspace addresses are unchanged and nothing else redirects. A workspace's Settings row is drawn only when it has no operating page. A workspace with no row the person may open draws nothing. Administration follows below a rule and, entered, keeps its own context with its landing named Overview (sidebar, breadcrumb and page heading: `features/administration/landing-title.tsx`). The list scrolls on its own between the fixed header and account footer, on the collapsed rail too, with a 4px scrollbar that has no track or arrows (Firefox's thin scrollbar), where a rule, with equal space above and below, separates one workspace's glyphs from the next; on the rail the heading is visually hidden (`sr-only`, no box) and still names its group. It brings the selected row into view once on arrival. On a phone it is the same list in the navigation sheet. The layout is offered in Settings as *This browser* and, while it is the application default, as *Default navigation* (stored as no layout, ADR-068). The stored account default stays `contextual`, `unified` or none, because the stored column accepts only those. In the focused and visible layouts nothing here changes.

The first-run personal setup (`features/account/personal-setup.tsx`) opens from `OrganizationFrame` while `account_profiles.personal_setup` is `due` and the address is one of the business's own pages other than Setup and Administration (`showsSetupStatus`), and never in recovery. Settings › Display reopens it in replay mode.

## Shared Calendar

Primary navigation is Home, Search, Calendar and Library at every organization depth. Calendar opens the canonical `/calendar` route without entering a workspace, defaults to authorized organization data and owns its selected state and page location. Workspace Calendar URLs redirect with date/view/filter intent preserved. Day, Week, Month, event editing and cancellation reuse the existing renderer and commands. Creation requires a visible workspace choice when the entry context supplies none. Calendar and Work Schedule share one calendar composition (`CalendarWorkspace`): a single control band above the board, then the board filling the remaining height. The band groups the period (previous, Today, next, and the period label, which opens a day picker), the organization timezone every time is read in, the view, the filters and creation (New event on Calendar, New work on Schedule), and wraps when the working area is narrow. An ordinary empty period is the empty board, with no separate message. An unavailable or restricted source is stated as a notice beneath the band. Loading stays explicit. Calendar is not an operator workspace; Work Schedule remains the resource scheduling surface (ADR-052).

Calendar permissions follow ADR-065. Without `calendar.event.create` there is no New event, and an event opens read-only unless the person may change it. The event panel offers All day, Assigned to (only with `calendar.event.assign`; otherwise new events are unassigned or one's own), and, for an event not yet linked when any Google calendar publishes, Google calendar (GildOps only, or a calendar, defaulting to the one set for that workspace). A linked event shows its state: in step, waiting to send, conflict (Keep this version, Keep Google's version), error with its reason (Send again), deleted in Google, or no longer synchronized. The Connected calendars source shows events from import-only Google calendars as plain, read-only entries; how many recurring series were left out is a notice beneath the band. After a save, a cancellation, a conflict choice or Send again succeeds, a toast says what changed and, separately, where Google stands as recorded after the send attempt: up to date, queued, retrying with its reason, or not updated with its reason. It never says Google is up to date unless the send was recorded as in step. A refused save keeps the panel and what was typed, and moves focus to the reason. When Google still needs attention after a conflict choice or Send again, the panel stays open on its status.

## Library navigation

Library is shared infrastructure, separate from the Workspace list.

Library is one control in the primary sidebar group. It is a trigger, not a link: it opens an anchored popover whose entries come from `LIBRARY_SECTIONS` and link to each section's route, with the current section marked. `/organizations/{id}/library` redirects to Files. Each section page keeps its tab strip, so the sections stay one click apart. "Library" is a plain-text ancestor, since `/library` only redirects. Target (ADR-047, not yet implemented): a section without working behaviour is hidden from the popover and tab strip in production until it has some, and its route remains. Knowledge lists every source an agent can answer from (today, published Studio websites) with the agents that use each, linking to each agent's Knowledge section, for a member who may manage agents. Where the business has agent tools, anyone else is told their role cannot see knowledge sources (the restricted state, never the empty one); where it has none, the section shows its empty state. Templates lists where each kind of template the person may open is kept, linked to its owner under the same check as the sidebar and that page (`templateOwners`, `lib/application/library/template-owners.ts`); someone whose role opens none of them is told so in the same restricted state. A section is restricted only when it would open with the person's permissions set aside (`sectionAccess`, `lib/application/library/section-access.ts`). Library copies, edits and grants no template. Media, Collections and Trash are still listed without working behaviour.

**Template ownership.** Each kind of template stays typed and owned by its workspace (`docs/domain-model.md` → Template); there is no shared template catalogue.

| Template | Owner and page | Who may open it | In Library → Templates |
| --- | --- | --- | --- |
| Message templates (automation email) | Automations → Message templates (`automations/messages`) | `automation.manage`, with Automations | Yes |
| Website, page, section and form templates | Studio → Templates (`studio/templates`) | `organization.manage` | Yes |
| Checklist steps by work type | Work → Work types (`work/configuration`) | `field.manage` | Yes |
| Starting templates (whole-business setups) | Administration → Starting templates (`administration/templates`) | GildOps staff, `platform.catalogue` | No: GildOps' own, not the business's |
| Role presets | Settings → Roles & permissions, while editing a role (built into GildOps) | Whoever may edit roles | No: suggested permissions, not the business's content |

Its navigation may expose real Library capabilities such as:

- Files;
- Media;
- Templates;
- Knowledge;
- Collections;
- Sources;
- Trash.

Do not expose a destination merely because its eventual taxonomy has been named.

Every Library section's header carries the section tab strip in its leading region and the section's own action in its trailing region. Files is a collection: its action, Upload, opens a focused dialog that uses the same file control and action as record uploads, and what the Library holds (file count, total size, files no record uses) heads the results. Search, type, use and sort are the shared collection toolbar. A Library with no files shows one empty state in place of the toolbar and table.

**Knowledge (ADR-069).** Library → Knowledge's header carries New article for writers. Below it, an Articles/Websites view switch appears where the business has AI agents; Websites keeps the earlier knowledge-source list, and a member who cannot manage the organization sees it as restricted. Articles is a collection: search, then Category and, for writers, Status as filters, rows of title, summary and category · updated date · author with a status badge for writers, and the shared pager, which alone states range and total. An article page is a reading page: its title stays visible under the trail (ui-system.md, Reading title), with status, publication date and author, revision and category as metadata, and Edit or Edit draft, History, Publish (an article never yet published) and Archive or Restore from archive as actions for those permitted. Edit and History are operational pages: the trail ends in Edit or History and their heading is not repeated. Edit shows the article's status (Draft, Published, or Published · draft changes) and Discard draft where a published article has one; the editor is title, summary and category, a Write/Preview switch over the body with the Markdown format as an inline hint, a change note once the article has been published, then Save draft, Publish, and Cancel or Close. Feedback after an action is a toast; a refused stale save stays as an alert with Reload the latest version, and the typed text is kept.

Navigation requires a real surface.

## Administration navigation

Administration uses the shared surface contracts:

| Surface | Composition |
| --- | --- |
| Dashboard | `WorkspaceHome`, permission-filtered destination table and optional `WidgetGrid` health summaries |
| Collection or operational workbench | Fluid `AppPage`, one `PageHeader`, shared sections and `DataTable`; `ViewNav` for URL-backed views |
| Organization record | `AppPage`, `TenantWorkspaceHeader` over `PageHeader`, `ViewNav` for the record's contextual pages |
| Product-family record | `AppPage`, `RecordHeader`, `WidgetGrid` and the existing content tabs; no default description below the heading |
| Full account settings | `AppPage width="form"`; the same configuration content as the Configure drawer |
| Configuration groups | Shared `GroupHeading`, controls and validation; Appearance presets own styling |

The page frame owns gaps between regions. Child sections and tab bars do not add a second outer
margin. Only destinations with real pages appear as breadcrumb ancestors. Container and control
styles come from shared primitives and semantic tokens.

Administration applies the interaction choices in `docs/ui-system.md` as follows:

| Work | Container |
| --- | --- |
| Cross-account inventory, reconciliation, organization records or a subaccount operation with several consequences | Full page/workbench |
| Provider-account settings or catalogue settings while the source record remains useful | Shared Configure drawer / `PageDrawer`; full settings uses the same form |
| Find and buy a number | Full page beneath the organization's Providers view (`…/providers/numbers`): criteria in the address, results below, each purchase through the shared confirmation dialog with its price and consequence |
| Provision organization, rename a subaccount | Focused shared dialog |
| Disable an account, suspend/close a subaccount, permanently release a number | Shared confirmation dialog with target and consequence; `ConfirmSubmit` waits for the real action |
| Bounded reversible row values | Inline controls, with server validation and a toast after success |
| Several available commands | Shared menu leading to the appropriate action surface |
| Genuine dependent choices | Wizard only when a reviewed draft survives navigation; ordinary provisioning remains repeat-safe server work rather than an invented wizard |

Generic and Twilio account disabling use the same status action and confirmation control.
Inline confirmation paragraphs are not a second interaction pattern. Validation remains beside
the control; unresolved account failures remain visible; successful operations use toast feedback.

Organization administration and operation inside an organization are separate. The record's
Overview, Connections diagnostics, Usage and Failures require `platform.organizations`; its
Providers view requires `platform.providers`, including direct URL access. Each tab is filtered by
that requirement. A provider operator may reach resource management from Twilio without receiving
organization-management tabs or an Organizations-list link. Organization records, including their
Providers tab and nested acquisition pages, belong to Organizations. The shared shell selects
Organizations when that destination is authorized. Infrastructure → Providers remains the global
provider-management context. Provider-only staff select their authorized Infrastructure → Providers
entry without receiving organization-management destinations. Breadcrumb ancestry still describes
the organization record, with unauthorized ancestors rendered as plain text. Route authorization
remains `platform.providers` independently of selection or ancestry; organization management alone
does not admit provider operations. Nested pages keep the Providers record tab selected.

Connections here are bounded support diagnostics over the tenant's canonical Connections, not
another account editor. Start support session names an audited diagnostic session; it never grants
tenant Membership or enters tenant operations. Open business is offered only when the canonical
membership list already includes the target organization. CRM and Finance links retain their own
permissions in GildOps' operating organization. Health summaries link to organization records only
when the operator also has organization-management authority.

Administration is an entered context of GildOps' own organization, at `/organizations/{goldId}/administration/**`, drawn by the same organization shell, header, Agent, appearance and responsive navigation as every workspace (ADR-057). There is no standalone Platform application or shell, and the retired `/platform` addresses do not exist. The business switcher lists organizations only. GildOps' configured operating-organization Membership and exact live platform permissions remain required (`requirePlatformScope`); the URL conveys no authority. Customer organizations never receive the entry.

`lib/navigation/administration.ts` owns destination URLs and required permissions. In GildOps' sidebar, Administration is one private row after the workspaces; entering it replaces the sidebar with its own groups, with Home as the way back:

```text
Dashboard
Organizations
Starting templates
Infrastructure
  Providers
  AI answering
Reliability
  Failures
  Billing deliveries
Developer
  Products
  Meters
  Connectors
```

Developer (ADR-062) engineers the platform; everything above it operates the platform. It requires
`platform.developer`, is guarded once by `developer/layout.tsx`, and each of its actions proves the
permission again before the database function checks it a third time.

Administration manages no money: plans, prices, subscriptions, supplier costs and economics are GildOps' Finance (Catalog & Pricing, Subscriptions, Costs, Economics). What a plan switches on is edited in a section of the plan's own item in Catalog & Pricing, by members who also hold `platform.catalogue`. An organization's record holds its identity (stable ID and slug), lifecycle, service access, the plan and add-ons it holds with their start date, provider resources, integrations, metered usage in units, failures and support sessions, and links to its subscription in Finance and its customer in CRM for members who may open them.

Developer → Products describes the Product/Module/Feature capability catalogue. Its Legacy
line items view preserves existing billing references and edits their display/lifecycle metadata;
it creates no plans, prices or entitlements. New sellable plans and add-ons are recurring Finance
catalog items with a separately authorized switch list. Provider provisioning remains an explicit
infrastructure operation, not an automatic consequence of a plan being listed or paid for.

Dashboard is offered to every authorized platform operator; each other destination requires its
own permission. Health summaries require `platform.health` even on Dashboard, and summary links
require the target area's authority. Tenant vocabulary does not relabel control-plane concepts.
Administration shows no organization setup status and offers no Return to setup.

## Workspace Configure doors

The control, the sidebar row and the breadcrumb are labelled "Settings", and each area's page title is "X settings" (Work Order 4, docs/ui-system.md → Words we use); routes and code names keep `configuration`.

No workspace has a settings landing page. Every other workspace Home reaches its configuration through `WorkspaceConfigure`, which renders `ConfigureMenu` over the doors `workspaceConfigureItems` grants the member: nothing, one link named for its page, or a Settings menu of direct links. Finance, Marketing and Automations register no doors, so their Homes show no Settings control and their sidebars no Settings row (Finance's price book is its Catalog & Pricing destination; currency is a General setting and payment collection is Settings → Customer payments). A door that configures one of its own workspace's destinations (`destination` in `CONFIG_TARGETS`: Work types → Work items, scheduling hours → Schedule, Support's Queues and Service levels) draws no Settings row; it is reached from that page's Settings control and the destination stays selected while it is open. Work therefore has no Settings row; another workspace may still link the same editor (Communications' Business hours). The Dialer offers only its calling doors (Calling & routing, Numbers & assignments). In the sidebar, a workspace's Settings row is a direct link when the member has one door, and otherwise a heading button that expands and collapses the doors; on the collapsed rail it opens the navigation with the group expanded. "Settings" is a plain-text ancestor in the breadcrumb, and the phone's Up control skips it. Work has no such level: its editors sit under the page they configure (Work items, Schedule), and Work pages name that parent with the business's own label for it. Each old `{home}/configuration` address (`sales`, `comms`, `support`, `field`, `finance`, `studio`, `ai`) redirects on the server to the first door the member may open, or shows not-found when there is none; `finance/configuration` instead redirects to Customer payments (General for a member who may not open it). A configuration-only member's workspace row opens that first door directly. Contacts offers Contact settings for relationship stages and fields. Pipeline offers opportunity-stage settings, with one Set up stages action while empty. These editors retain their existing URLs and select the owning destination; operators see no duplicate CRM Settings branch. Configuration-only members retain independently authorized access. The Relationship pipeline links straight to Relationship stages for members who may open it.

## Agent rail

Below 768 px, Agent is a fullscreen native modal dialog, with the shared header-height band, safe-area padding and visual-viewport height/offset so its composer follows the visible viewport. The browser isolates background focus and interaction; nested Radix History and Context popovers portal inside the dialog. Agent opens from the header on a phone too; closing it returns focus there. The Menu does not repeat it. Escape dismisses a nested popup first, then Agent. Tablet (768–1279 px) keeps the right overlay; desktop (1280 px and above) keeps docking, resizing and persisted width, including the wide layout at 1720 px. Agent's leading-edge handle is the shared `ResizeHandle` every page drawer uses: a double click or Enter restores its default width. With Agent docked at 1720 px and wider, a page drawer measures the room Agent leaves; if that would squeeze the page, the expanded sidebar collapses while the drawer is open, as at any desktop width (docs/ui-system.md, Page drawer layout).

One dialog element and conversation subtree remain in place across layout changes and stay mounted after first opening. Native modal activation changes browser presentation without reparenting React content; lazy organization-keyed bootstrap, drafts, uploads, selections and pending actions remain with the existing controller. Page-support panels retain their separate nonmodal geometry. The permanent operator identity/scope banner is omitted; recoverable errors remain. Context is the one composer popover: it lists what the Agent sees, holds the one per-conversation control (include the open record) and, for people who manage the business, links to Agent settings in the AI workspace. There is no separate Configure and no model choice: GildOps chooses the model. Answers render as formatted text with Copy and Ask again beneath them, and a question in flight waits in an Agent bubble.

## Persistent application controls

The persistent organization header holds the navigation toggle, the page's location and Agent, at every width, and nothing else: any further control takes its width from the page's name, which on a phone leaves no name to read. Team and Connections are Settings destinations; a connected account that stops working is an item in Home's Needs attention for the members who can reconnect it. Setup, Activity and Help for this page are rows of the account menu. Activity opens the panel named Organization activity. Its nonmodal responsive panel shows chronological recent history, actor and time, useful authorized record context, and canonical links, with loading, empty, error/retry and bounded Load more states. The shell supplies it independently of page Activity; both retain state, with the selected secondary panel visible. Global Activity overlays the page at tablet/desktop widths and uses nonmodal fullscreen presentation beneath the application header on phones; Activity and Agent follow last-opened arbitration, while existing page panels retain wide coexistence with Agent. Escape and Close restore the entry point. Activity uses the shared drawer header, resize handle and Expand/Restore controls, with browser-local widths under the account-scoped `organization.activity` key. Back from a contextual feed returns to the preserved inspector when present, otherwise to all Activity. No unread indicator or notifications model is added; Administration pages show no Activity control (ADR-053). A record or business area can open the same panel narrowed to itself (`openActivity`): the panel says what it shows and a Clear filter control returns it to the whole organization, and the account menu's Activity always opens it unfiltered. A narrowing only removes rows; each still passes the same membership, family and record checks, so a member who may not read a record gets an empty list, never its history. The Contacts page Activity control opens it under the validated `customers` scope; the contact panel's View all activity opens it for that contact. These entry points share one feed, not parallel history lists. Agent runs and automation runs are not events, so they stay in their own specialized views (AI → Interactions, Automations → Runs) and are not filters of this panel.

Help for this page is an account menu row at every width (ADR-070), and shares Activity's secondary footprint: one of the two is open at a time, each keeps its own state, and page drawers, inspectors, Agent and the call dock are unaffected by either. The shell supplies its panel (`HelpPanel`, keyed by the business) beside Activity's, never in Administration or recovery. The panel loads on first open from `helpPanelAction`, which reads only the address's path inside this business, derives its location on the server and returns published product Help; `helpPanelArticleAction` reads one article and offers its Open action through `helpDestinationHref`. Relevance is `lib/help/context.ts`: exact destination, the article's listed pages, the owning workspace, then getting-started.

The sidebar footer holds the Account/session menu, which represents the signed-in person: Finish setup
(only while the business is in SETUP, with the required steps left), Settings, Activity, Help for this page,
Help & documentation, Contact GildOps Support, then Sign out. Activity and Help for this page open their panel beside the page; from a phone's Menu the sheet closes
first, and closing the panel returns focus to the control that opened it. Help and Contact are organization-scoped
and appear only where an organization is in context. A Help article's trail is Help › its title, with
the title visible as its reading title; below tablet width, where the phone's Up control cannot name Help
(it accepts sidebar destinations only), the article also links All help articles. Agent is in the header at every width. Locked
organizations keep the Plan & usage recovery destination as their Settings entry. The no-organization
fallback offers personal Settings without inventing an organization Help or Platform context.
Administration is reached from GildOps' own sidebar, only with server-resolved platform authority,
and the account menu never links to it.
`AccountMenu` owns the footer presentation, identity and Sign out. `settings-icons.ts` owns recognizable Settings destination icons, used with accessible
labels and rail tooltips. The existing `SettingsNav` retains search and closes the mobile Sheet
on navigation. Back to app validates its per-tab hint against current authorized destinations
and falls back to organization Home. Stored navigation is never an authorization authority.

## Administration and the business telephone

Administration is part of GildOps' organization layout, so moving into it keeps the business telephone runtime like any workspace. The business switcher changes business context only. `NavigationActivityContext` carries only a retention hint from the persistent telephone owner. During an active call, cross-business and global personal Settings links open a separate tab. Ordinary same-organization configuration, General Settings and workspace navigation reuse the existing telephone runtime. This does not provide call continuation after reload or browser termination.
