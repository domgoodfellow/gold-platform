# GildOps UI System

## Core rules

These rules apply to every UI change on an operator surface: the application workspaces, Settings, Setup and Platform. Public surfaces (the GildOps marketing site, public customer pages, tenant website renderers and sign-in) follow `docs/public-web.md`. Workspace and feature specifications are in `docs/surfaces/`.

Users are trained, repeat operators. Screens do not explain themselves.

- **No eyebrows.** No small, uppercase or letter-spaced label above a page, section, panel or card heading. Location belongs to breadcrumbs and `PageLocation`, so a label above the heading only repeats it.
- **Group labels are not eyebrows.** A group label over list items (`GroupHeading` over its list) is allowed; a label above another heading is an eyebrow.
- **No default subtitle.** No subtitle or description under a heading unless it passes the content test below. A sentence under every heading teaches people to skip all of them, including the one that matters.
- **No restating or describing.** Do not restate a label, describe a feature, or add copy because a surface looks empty. People learn what a feature does once; the sentence stays on screen every visit.
- **Lightest fit.** When explanation is genuinely needed, use the lightest fit, in this order: a clearer label; an inline helper (format, consequence, an actionable blocker, or the meaning of an unfamiliar business term; never a description of the feature); an info popover (supplemental, works by touch); an empty state (what the section is for, shown only while empty); documentation. Never a paragraph on the working surface. Each step down costs the person more attention, so stop at the first that works.
- **Tooltips.** Tooltips name icon-only controls or add nonessential clarification. No info icon on every row. A repeated icon becomes noise and hides the one row that needs it.
- **Feedback.** Feedback after an action is a toast. Persistent alerts are for unresolved, account-affecting or safety-critical conditions. Critical information never lives only in a tooltip, a toast or a colour, because each of those can be missed or not perceived at all.
- **Containers.** Container choice (card, panel, list, surface variant) follows the existing shared components and the Appearance presets. Do not change a surface's containers unless the work order asks. Shared containers are what carry Appearance and brand to every page.
- **Precedent.** Existing code is precedent only where it satisfies these rules. Older screens predate them and are not a pattern to copy.

### Content test

For every visible supporting sentence, ask:

> What decision would be worse without this text?

If none, remove it or move it to a disclosure the person chooses to open.

A familiar destination needs a page title and nothing more. A route-level description needs a demonstrated orientation or decision purpose. A self-evident label needs neither an icon nor a subtitle.

Defaults:

- Settings row: label plus the operative value, state or control. An explanation is added only where an option is unfamiliar.
- Record row: primary data plus the key state or action. Metadata and history appear on request.
- Feature row: name, current state, and the one action allowed. Setup blockers and upgrade detail appear when they apply.
- Section: heading and content. A section heading earns its place by separating meaningful groups, not by adding a layer.

### Disclosure patterns

Choose the lightest pattern that still lets the person finish the task.

| Pattern | Use for | Never for |
| --- | --- | --- |
| Tooltip | A short, nonessential clarification, such as an icon-only control's name, on hover and focus | Guidance the person must read, or anything interactive |
| Info popover | Supplemental explanation that must also work by touch; opens on click, tap or keyboard. Use the shared `InfoPopover` | Instructions required before an action |
| Collapsible region | Optional advanced detail, or a long configuration group | Hiding a required step or an active blocker |
| Inline helper or validation | An instruction needed before acting, format, consequence, error recovery, an actionable blocker, or the meaning of an unfamiliar business term | Describing a feature or restating the label |
| Toast | Brief feedback after an action the person just took | The only place a critical message appears, or feature promotion |
| Persistent alert | Safety-critical, account-affecting or unresolved conditions that need sustained visibility | Routine confirmation |

Requirements for every disclosure:

- it opens and closes by keyboard, with visible focus and a way to dismiss it (Escape for floating content);
- its trigger has an accessible name and exposes expanded state;
- it works by touch, with a target large enough to use on a phone;
- critical information is never held only in a tooltip, a toast or a colour.

Do not add an info icon to every row.

---

## Purpose

This document defines the **canonical user-interface and interaction system for GildOps**.

It answers:

- How is the application organized from the user's perspective?
- What UI layers exist and what does each own?
- What makes a page a Workspace Home, Collection, Record Detail, Settings page or operational console?
- How are navigation, page identity, actions, spacing and responsive behavior expressed consistently?
- Which patterns should be reused rather than rebuilt route by route?
- How is a rendered surface considered verified?

This document defines current UI rules.

It does not describe implementation history.

Product ownership belongs in `docs/product.md`.

Domain ownership belongs in `docs/domain-model.md`.

Application layering belongs in `docs/architecture.md`.

Historical UI decisions belong in `docs/decisions/`.

---

## Core principle

The interface exists to translate human intent into software capability.

The user should not need to understand:

- database structure;
- package layout;
- provider architecture;
- billing catalogue internals;
- route implementation;
- shared-engine boundaries;

unless one of those concepts is itself the user's task.

Design around:

```text
User goal
↓
Recognizable place
↓
Clear action
↓
Immediate feedback
↓
Durable result
```

Not:

```text
Database table
↓
Generic page
↓
Generic cards
↓
Buttons
```

---

## UI hierarchy

GildOps uses the following UI hierarchy:

```text
Design tokens
↓
Primitives
↓
Shared application components
↓
Patterns
↓
Surface archetypes
↓
Feature composition
↓
Routed pages
```

Each level has a different responsibility.

---

### Phone number presentation

`apps/web/lib/display/phone.ts` owns phone display formatting. Complete North American numbers
read as `(416)555-0176`, including stored `+1`, eleven-digit and ten-digit forms. International,
partial and extension-bearing values keep their existing spelling; do not guess another country's
grouping. Apply formatting to visible text only: stored values, `tel:` links, identifiers and
calling/messaging payloads retain canonical values. `PhoneInput` keeps the editing text and caret
while focused, leaves the field value and selection unchanged on focus, and shows formatted text
at rest. New input is parsed and validated by
`apps/web/lib/phone.ts` using maintained telephone numbering metadata, then submitted as E.164.
Canada is the explicit default dialing country when no country code is given; currency and locale
never choose it. Explicit international country codes are preserved. Invalid, incomplete and
extension-bearing values block submission with actionable feedback. Requiredness and any additional
field pattern apply to the normalized value, not the displayed text. Server commands repeat
normalization and validation before persistence, matching, API requests or dialing. Display formatting
does not rewrite existing records; the existing database matcher supports legacy Canadian domestic
contact values without migrating those records.

### Design tokens

Design tokens define reusable visual roles such as:

- color;
- typography;
- spacing scale;
- border/radius;
- elevation;
- control size;
- breakpoints;
- motion;
- shell geometry.

Values live in the implementation, not duplicated in this document.

Routes do not invent new token values for local convenience.

---

### Brand and theme

#### Semantic visual foundation (Slice A)

`apps/web/lib/design-system.ts` owns the closed Minimal, Layered and Expressive preset
registry, typed selections, safe token resolution and shared surface variants. All presets
resolve to the same roles in `apps/web/app/globals.css`: existing page/surface/text/brand/status
colors plus raised/recessed/accent surfaces, strong border, focus, pressed feedback, radius,
elevation/overlay shadows, caption/body/title/display typography, control height/spacing and
motion durations/easing. Minimal is flat: lighter borders, no elevation, neutral selection.
Layered adds restrained hierarchy, moderate elevation and a faint brand tint on selection.
Expressive adds larger shapes, stronger depth and a restrained brand-tinted selection. Panels,
configuration editors and board columns retain their normal thin borders on every side, with
no decorative top stripe. The preset tokens `--visual-border-strength` and `--visual-selected-mix` carry these
differences; selection keeps its neutral foundation with a 4% brand mix in Layered and 8% in
Expressive. Elevation describes a surface on the page: a card, panel or metric tile inside another card, panel or table frame keeps its edge but drops its own shadow. A selected row, step or list item uses the shared selection fill (`bg-selected`), never the hover colour. Buttons take the preset's control depth (`--visual-control-elevation`): none in Minimal, a hairline lift in Layered, a soft lift in Expressive; ghost, link and disabled buttons stay flat, and pressed feedback replaces the lift during activation. Segmented tabs use selected fill and weight; line tabs use their existing underline.
Selectable cards use selected fill and a foreground border (with caller-supplied checks where
appropriate), without a second brand ring or elevation. Hover remains subtle and transient,
pressed feedback lasts only during activation, and the keyboard outline stays independent.
Accent surfaces use `--visual-accent-mix`; elevation describes surface hierarchy,
not selection. No preset changes status colors, the focus indicator or brand
contrast derivation. Color always accompanies a label, icon, border or selection state.

`VisualScope` is an explicit opt-in boundary. Account shells apply only saved personal choices;
an absent preference row selects no preset and retains existing classes and behavior. Every scope
restarts from the platform token defaults, so a nested scope never inherits its parent's preset. `designProperties` admits only
closed registry values, never arbitrary properties, CSS strings or tenant styles. Appearance
uses existing forced light/dark roles; system appearance inherits the host scheme. Brand
accent, on-accent and readable link colors remain owned by `brandPalette`/`BrandStyle`.
`VisualScope` supplies its DOM container to shared Radix dialog, dropdown, popover, tooltip, sheet and drawer portals
so their scheme, density and tokens survive portaling. Consumers outside a scope continue
portaling to the body. Do not clip the scope or apply transforms that change fixed positioning.

Canonical variant ownership:

| Concern | Owner and supported API |
| --- | --- |
| Card | `@/components/ui/card`: default, quiet, outlined, elevated, accent; web `surfaces/card` forwards the variant and renders as any element (`as`), taking that element's own attributes; `Widget` is built on it |
| Table frame | `components/display/table` `TableFrame`: the surface under every table; `DataTable` includes it; gives way inside another surface |
| Operational panel | `components/operational/primitives`: same surface variant map, existing density and composition retained |
| Button | `@/components/ui/button`: existing variants plus soft and loading; web `controls/button` maps soft/ghost tones and forwards loading |
| Selectable card | `components/controls/selectable-card`: native button over shared Button; aria-pressed, selected fill/border, keyboard focus outline, caller-owned selection policy; no nested actions |
| Radio card | `components/controls/selectable-card` `RadioCard`: one choice of an exclusive set, a native radio drawn with the selectable card's selected fill, border, radius and focus outline; the caller's fieldset names the group, arrow keys move the selection, the label alone names the choice; `disabled` dims one option and takes it out of the arrow-key order (a disabled fieldset does so for all); an optional `preview` is an inert picture (never focused, announced or followed), e.g. the navigation layout samples, which the real sidebar renderer draws inside `NavigationSampleScope` (`components/navigation/navigation-sample`) so their links never prefetch. Visual style and navigation layout choices use it |
| Tabs / segmented content | shared Radix Tabs; `TabsList` segmented (default) or line; URL navigation uses `ViewNav` |
| Menu / popover | shared Radix content: menu default/comfortable density, popover default/compact; scoped tokens preserve keyboard behavior |
| Select / Combobox | `@/components/ui/select` (Radix Select) and `@/components/ui/combobox` share one trigger, popup and item style; web `controls/select-field` owns form membership (see Selection controls) |
| Toolbar | existing `components/display/data` Toolbar: default, quiet, outlined; layout container, not an ARIA toolbar with unimplemented arrow-key behavior |
| Input / field group | shared Input default/filled (forwarded by TextInput), shared FieldGroup default/inset; web FormField owns label/hint/error association |
| Feedback | shared Alert adds success/warning alongside default/destructive; operational StatePill remains the status vocabulary |

Loading buttons retain their accessible label, expose aria-busy and disable native activation.
Callers supply a meaningful loading label. Pressed and selected states retain non-color cues;
error states use aria-invalid and associated messages. Focus stays visible independent of brand
color. Compact density cannot reduce scoped phone controls below 44px. System reduced motion
always wins; personal reduced motion may additionally remove motion, but never force it on.

Scoped light-mode status values use darker platform-owned shades to maintain text contrast
on recessed/tinted surfaces; this is independent of every preset and tenant brand. Forced
appearance re-resolves destructive and neutral accent aliases in its own scope. Brand previews
continue applying their explicit derived brand properties over those neutral defaults.

Configuration contracts:

- `PersonalAppearancePreferences`: Account/person-owned theme, density and motion (ADR-081). Settings › Display
  persists this contract as described below. `ResolvedAppearance` is it over the business's `OrganizationDesignDefaults`.
- `OrganizationDesignDefaults`: Organization-owned operational preset, density, shape,
  background. Stored in `app_style_settings`, read by `getAppStyle` and written by `setAppStyle`
  (`organization.manage`), edited beside the brand in Studio → App & brand. Theme and motion are each person's alone, so a business has no default for them.
- `StudioWebsiteDesignOverrides`: Studio-owned public website design and section overrides,
  scoped to section IDs. Future values must be validated, revisioned and snapshotted by the
  existing publication boundary. No public schema, renderer or publisher changes in Slice A.

Operational precedence: established platform defaults → organization defaults → explicit
personal preferences; undefined personal fields inherit (`resolveDesignSelection`). Shape and
density override their preset roles. OS reduced motion remains an unconditional cap. Brand
identity remains orthogonal and its status exclusions/contrast rules cannot be overridden.
Public design precedence: public defaults → organization brand identity → website design →
section overrides. Personal operator preferences never enter public snapshots. Studio's editor
chrome consumes operational tokens; rendered website sections and form previews use the
`data-public-design` boundary. Never put website overrides on the app shell.

#### Personal display

`/settings/account/display` is a personal Settings destination in `PERSONAL_SECTIONS`.
`projectSettingsNav` derives personal entries from that registry; `AccountSectionNav` uses it
for accounts with no organization shell. The `org` query is only a return hint validated against
the caller's memberships by `PersonalSettingsShell`. Profile remains the default destination.

`lib/domain/identity/appearance.ts` owns validation, verified permanent-account identity, reads,
and saves. `account_appearance_preferences` owns persisted selections, independently of
profiles, memberships, brands and public website revisions. There is no automatic row creation.
A successful missing-row read means legacy defaults; failed reads are errors, never defaults.
Reset deletes the row. Save stores only closed choices; blank preset/density/shape values inherit.
Theme is system/light/dark; motion is system/reduced; background is none (stored as null),
gradient, grid or ambient3d. Last successful account save wins.

#### Background treatments

A background treatment is part of the business's app style (Studio › App & brand), never part of a preset or of the brand customers see.
`DecorativeBackground` (`components/display/background-treatment.tsx`) is the only component that
draws one. `ApplicationCanvasBackground` mounts it once in `AppShell`, beside the sidebar and
beneath the global header, across Organization, personal Settings and Platform frames. The
viewport-sized layer stays sticky in the existing main scroller; its negative margin leaves page
geometry and bottom clearance unchanged. Long pages retain the treatment throughout scrolling.
The main scroller is isolated, never transformed; the sidebar, header, opaque content surfaces,
drawers and portal overlays keep their separate layers. The layer is `aria-hidden`,
`pointer-events: none` and below content, with no focusable descendants. Workspace introductions
draw no extra treatment and gain no treatment-dependent spacing. Colours come only from brand
and neutral tokens. Bounded Appearance and Branding previews use the same renderer; public
websites, marketing, booking, forms and customer portals never mount the personal canvas layer.

- None (default): nothing is drawn; canvas and page geometry stay the same.
- Ambient gradient and Fine grid: static CSS.
- Ambient 3D: a Three.js wireframe surface in the brand colours, imported on the client only when
  chosen. Low-opacity lines soften at the edges behind content. It falls back to the static
  gradient when WebGL is unavailable, on narrow (≤ 40rem) or
  low-core devices, or on any load or start-up error, so it never blocks a page. It draws one still
  frame under system or saved reduced motion, pauses while the page is hidden, caps the device
  pixel ratio at 1.5, and disposes its geometry, materials and renderer on unmount. Reduced-motion
  changes take effect while mounted, and a still scene redraws when its canvas resizes. Static
  gradient and grid treatments use CSS only, with no animation loop.

`DisplayPreferences` saves each choice as it is made: the page is its own preview, a toast confirms it, and a refused choice
goes back to what is saved with the reason beside it. `DisplayControls` is shared with the first-run setup. `AppStyleControls`
(visual style as one native radio group, then density, shape and background) is drawn only by Studio's brand editor, which
keeps its draft, preview and Save look.

`AccountAppearance` reads under the caller's JWT and renders the semantic attributes during SSR.
It wraps OrganizationShell (Administration included), personal Settings' organization/fallback
frames, no-business onboarding and the signed-in invitation surface. The floating call card sits
inside the same scope while telephone providers remain above the shell. Dialer popouts copy the
validated account scope and observe saved updates. PageDrawer portals remain inside the existing
workspace rail host; they require no second theme provider. Scoped Sonner reads `VisualScope`;
`PublicFeedback` preserves the root system-themed toast surface outside account shells.

Forced appearance re-resolves sidebar and other aliases; the Tailwind dark variant uses a
container style query over the closed `--appearance-scheme` token, inheriting the nearest
explicit appearance or public boundary. `BrandStyle` uses its canonical palette's `light-dark`
link colors against the actual scope's color-scheme, including preferences opposite to the OS.
Platform-owned status colors and the OS reduced-motion cap remain independent of preference.

The production section renderer in Studio's WebsiteCanvas and FormRenderer previews reset to the
same public defaults in `globals.css`, while inheriting only validated brand identity aliases.
CSS scopes stop personal variants, density and motion overrides at `data-public-design`. Public
routes, private website previews, booking, forms and portal do not load account appearance.
No website schema, revision, publishing or organization-default persistence changes are included.

Slice C may persist organization operational defaults through one authorized domain owner and
resolve defaults before explicit personal fields. Slice D may persist validated website design
inside the existing revision/publication boundary. Both must preserve the separate public scope,
closed token registry, semantic status roles and unconditional OS reduced-motion cap.

The development-only `/dev/design-system` gallery renders real components in all six
preset/scheme combinations with a density selector, field error/disabled/loading states,
surface selection, schedule tabs/filter, truthful empty KPI and interactive modal/menu/popover.
It reads no tenant data. The exact route is anonymous only in development; the page rejects
production access. Production builds do not expose the gallery as an operational feature.
`/dev/compositions` (with the page it frames, `/dev/compositions/preview`) is the same kind of
development-only route for the public site's motion compositions (docs/public-web.md).
Use desktop, tablet and phone widths; inspect hover/pressed/focus, overlay focus restoration,
scheme inheritance, errors and reduced motion. This gallery is a test surface, not a new
Settings destination or another design system.

Slice B must add validated preference storage/readers and authorized organization defaults,
integrate Appearance with explicit precedence, and introduce Studio design persistence and
publication snapshots only after its own schema/security review. Expand operational scope
usage deliberately, with route-level visual regressions; do not bulk redesign routes.

An Organization's visual identity is a palette (a primary colour, plus an optional secondary and an optional highlight), a heading and body typeface from a closed list, and an optional logo. Authority is `brand_settings` (`accent` is the primary; `secondary` and `highlight` are nullable), read by `getBrand` and written by `setBrand` (`set_brand_palette` when the optional roles are sent, otherwise `set_brand_settings`, so a single-colour caller never clears them), `uploadLogo` and `removeLogo`. Nothing else stores brand state. A legacy single-colour brand renders exactly as before: the primary is unchanged, the secondary is derived from it and the highlight is the primary.

Resolution path:

```text
brand_settings → getBrand → organizationPalette → brandTokens → BrandStyle / brandStyleProperties → [data-brand] custom properties → shared components
```

- `organizationPalette` (`lib/domain/branding/palette.ts`) is the only place a role is derived. A stored colour is never replaced; for each role it derives a readable foreground (≥ 4.5:1), a text colour per scheme (≥ 4.5:1) and an indicator colour per scheme (≥ 3:1, for selected marks and outlines). Black, white and pale colours stay usable. Presets (Monochrome, Neutral with one accent, Complementary, Three colours) only fill the three values a typed hex would.
- `brandTokens` is the one place a palette becomes custom properties; the shell and both previews use it. Token map: `--accent` / `--on-accent` / `--accent-text` / `--accent-indicator` (primary: primary actions, selected states, links); `--brand-secondary` / `--on-brand-secondary` / `--brand-secondary-text` (supporting decoration); `--brand-highlight` / `--on-brand-highlight` / `--brand-highlight-indicator` (non-semantic emphasis).
- `BrandStyle` writes those tokens (theme-dependent values through `light-dark()`) with `--font-heading` and `--font-body` on `[data-brand]`, which the Organization shell and public pages set. Switching Organization renders the other Organization's style; nothing carries over. An Organization that has chosen nothing writes nothing and renders the platform's neutral look. A font choice applies without a colour.
- `[data-brand]` also sets `font-family: var(--font-body)`. Body text inherits from the `<body>` element, which sits above the brand scope, so the scope must apply the font itself.
- The brand editor also previews the three places a brand appears (App, Customer portal, Booking page) at `brandStyleProperties`' draft values; Studio Home uses the same pictures with the saved ones.
- The Branding preview renders the shared `Button` and `TextInput`, the three palette roles with their foregrounds, a selected row and a decorated workspace canvas inside its own `[data-brand]` scope whose properties come from `brandStyleProperties`, the same derivation the shell uses. `[data-appearance="light|dark"]` forces a scheme for the preview; a role that is an alias must be declared again inside that selector.

Role ownership:

| Role | Owner | Brand may change it |
| --- | --- | --- |
| Background, surface, border, text, muted, hover, selected, ring | Platform | No |
| Primary action fill, its foreground, branded links, selected indicators | Organization primary | Yes |
| Supporting decoration, non-semantic emphasis | Organization secondary and highlight | Yes |
| Danger, warning, success | Platform and domain rules | No |
| Heading and body typeface | Organization, from `FONT_STACKS` | Yes |

Use `bg-accent text-on-accent` for a branded action and `text-accent-text` for a branded link. Use `text-foreground`, not `text-primary`, for ordinary neutral text. Never colour an operational status with the accent: a status colour carries meaning the Organization cannot override.

Branding edits are a local draft over the persisted brand. An unfinished or malformed colour is rejected, blocks saving, and leaves the preview on the saved value. The secondary and highlight are optional, can be cleared individually and need a primary first. "Use platform default" clears every colour and resets both typefaces; it is saved like any other edit. Logos are uploaded and removed independently of colour and type.

Configuration ownership: Studio's App & brand (`studio/app`) owns the logo, palette, typography and the app's style, and its Words view (`studio/app/words`) what the business calls things. Its Public profile view (`studio/app/profile`) owns customer-facing name, tagline, description and contact details. Domains (`settings/domains`) owns the public booking address and connected domains. There is one brand editor, in Studio. A viewer's light/dark preference is personal and is never an Organization setting.

Not yet supported: separate logo variants for dark backgrounds, advanced colour overrides, and optimistic-concurrency checks on simultaneous brand edits (the last save wins).

No workspace spells a palette colour. A test (`tests/browser/workspace-hub-consistency.spec.ts`) fails if a hub paints one of Tailwind's default palette values, and `residual-polish` / `interaction-states` enforce the same in source.

---

### Shared operational components

`components/operational/primitives.tsx` owns the operational presentation vocabulary; `components/navigation` owns shared route navigation. A workspace composes these; it does not define its own panel, tile, badge, empty box or tab strip. They are presentation only: they take data and links, never fetch, and never decide permission.

| Component | Owns | A workspace still decides |
| --- | --- | --- |
| `OperationalPanel` | titled section: heading, count, destination link, action, explicit inset or edge-to-edge body, `compact` or `standard` density | the content and which destination it links to |
| `MetricTile` | label, value, detail, optional passive icon, linked or plain; `emphasis` only for a platform-reported exception; gutters follow Display density as cards do; `layout="inline"` sets the label beside the figure in a content-width tile for a row of headline counts | the figure, its meaning and its destination |
| `StatePill` / `StatusTone` | neutral, accent, success, warning, danger | which platform-owned fact maps to a tone; tenant labels stay neutral |
| `PanelState` | `empty`, `not-configured`, `unavailable`, `restricted` | the message and any first action |
| `ViewNav` (`components/navigation/view-nav`) | URL-backed sibling views; segmented by default, optional line; current view uses `aria-current="page"` and weight | the views and their URLs |
| `OperationalTable` | header, row and overflow geometry | columns and rows |
| `ConfigureLink` (`components/controls`) | the one "Configure" entry on a hub | the destination; it is never a second editor |

Page identity is `PageHeader` (or `WorkspaceHome`). Search and period filters sit in a toolbar under it, not in its actions, so the actions are the workspace's real tasks. Dashboard header exceptions: Finance in [docs/surfaces/finance.md](surfaces/finance.md#finance-dashboard-header); Work in [docs/surfaces/work.md](surfaces/work.md#work-dashboard-header). A restated purpose sentence is not used; factual metadata (period, timezone, working date) is `meta`.

Empty states are one of four facts and must not be rendered alike: **empty** (a true zero), **not configured** (something required is missing; link to where), **unavailable** (the read failed or could not be verified; never shown as zero or healthy), **restricted** (about the viewer, not the data). Optional polish, such as a missing logo or introduction, is a suggestion, not an exception.

### Navigation and list ownership

- `Tabs` owns in-place tabbed content, Radix keyboard behavior and content relationships.
- `ViewNav` owns URL-backed sibling views as Next Links, preserving browser history and optional scroll behavior.
- `ViewModeSwitcher` owns in-place collection presentation, using pressed buttons.
- `NavigationList` owns destination lists: named `nav`, `ul`, `li` and full-row links, optional icons, supporting text and chevrons, compact or standard spacing. Rows are undivided by default.
- `DividedList` owns divided record lists, including documents and chronological activity.
- `DataTable` owns structured comparable records, including financial records. Its optional `select` adds a leading tick column (and a labelled Select all above cards); the caller owns the selection and shows a selection bar (count, actions, Clear) only while something is ticked. A partly ticked Select all shows a dash, never a tick. A column's optional `sort` makes its heading a link that sets the collection's sort in the address, with `aria-sort` on the active one. A dense table may fold columns on a laptop-width container: `wide-table-and-card` columns show from 72rem and in cards, and a `narrow-table` column combines them below 72rem and never shows in cards.
- `OperationalPanel` owns operational content containers, not navigation or record semantics.

Tabs, ViewNav and interactive selection groups share the server-importable `tab-styles` contract.
Segmented is the compact navigation default: appearance-aware background, selected fill, radius
and control height. Line is an explicit underline variant with no selected fill. Global selected
styles are scoped to `data-variant`; do not rebuild either variant in a feature. Native button
filters retain their existing state and keyboard semantics. Wrap longer navigation sets; do not
clip items or introduce a horizontal tab scrollbar. Library destinations are reached from the sidebar Library popover and from the tab strip on each Library section page.

### Configure and readiness

Every configurable concern is one registered **configuration target** (`CONFIG_TARGETS` in `lib/navigation/workspaces.ts`): a key, a path, the entitlement it needs and the configuration permission it needs. Settings, Setup, workspace Configure controls and Home all resolve destinations from it; none holds a path of its own. A target with `directory: false` is a workspace-owned door: still one registered destination, reached from its workspace and not listed in the Settings directory.

A workspace Home has at most one Configure entry, and it is one of two things:

- **Contextual Configure** — the page-support rail (`PageHeader configure` with a `ConfigureRegistrar`), used only when the rail holds real controls for the concern (Work items, Schedule, Resources, Locations, Assets, Support). A rail mode with nothing registered is not offered, and a panel that would only repeat links is not registered.
- **Configuration destination** — `ConfigureMenu`, resolved on the server by `WorkspaceConfigure` from `WORKSPACE_CONFIGURE`. It applies the same entitlement-and-permission gate as the Settings directory, then renders nothing, one link named for what it opens, or a menu. It never opens a collection that merely relates to the workspace, and never offers a door the member may not configure or the business is not entitled to.

Readiness states are separate facts and are worded once (`ReadinessState`, `ReadinessBadge`): operational (proven), configured (present; the domain has nothing to verify with), needs configuration, needs verification, unavailable, restricted, not measured, not applicable. Entitlement, activation, permission, configuration, provider verification and observed operation are never collapsed into one flag. Setup importance (required, recommended, optional) is independent of operational state: only a required gap blocks launch, and launch is decided by the database's blocker authority, not by this vocabulary. Setup progress states required items outstanding separately from areas finished, and says that the latter includes optional areas. Unknown is never shown as healthy or as zero.

`interactive.tsx` holds the client-only pieces (`FilterMenu`, `RelativeTime`) so Server Component workspaces can use the rest.

---

### Primitives

Generic primitives live in `apps/web/components/ui`.

Examples include:

- Button;
- Input;
- Field;
- Card;
- Table;
- Dialog;
- Drawer;
- Sheet;
- Tabs;
- Switch (an on/off setting that applies at once, never inside a form that is submitted; a submitted choice is a Checkbox);
- Sidebar;
- Tooltip;
- Popover;
- Select and Combobox;
- Breadcrumb;
- Empty;
- Skeleton.

A primitive knows how a generic control behaves.

It does **not** know:

- what a workspace is;
- what Settings owns;
- what a customer record means;
- where page actions belong;
- whether a page is a Collection or Record Detail.

---

### Selection controls

There are three kinds of choice. Each has one owner.

| Choice | Use | Owner |
| --- | --- | --- |
| One value from a list (a form field or a filter) | Styled Select; a searchable Combobox when the list is long | `SelectField` (`components/controls/select-field.tsx`) over `@/components/ui/select` and `@/components/ui/combobox` |
| Free text with suggestions (an industry, a tag) | A text field that suggests values but keeps any text typed | `SuggestionField` (same file) over `ComboboxInput` |
| An action or a destination (Configure, row actions) | A menu | `DropdownMenu`, as in `ConfigureMenu` |

The application authors no native selection popup: no `<select>`, `<option>` or `<datalist>` element and no `<input list>`. `tests/architecture/static/selection-controls.test.ts` enforces this. A menu never stands in for a value field, and a value field never runs an action.

`SelectField` behaves like the native field it replaced:

- It takes typed `options` (`value`, `label`, optional `disabled`, `group`, `description`, `keywords`). Values are domain values, never display labels.
- A hidden text input carries `name`, `form`, `required` and the current value. FormData, server actions, required-field validation and `form.reset()` work as before, and an invalid required field sends the browser to the visible trigger.
- It is controlled (`value` with `onValueChange`) or uncontrolled (`defaultValue`). Handlers receive the value, never an event. With no starting value it chooses the first enabled option, as a native select does, unless a `placeholder` is given. In that case nothing is chosen.
- An empty-string choice ("None", "Any", "Unassigned", "Default") is a real option and is submitted as the empty string. Radix Select cannot hold an empty value, so the field carries it under an internal key and converts it back. No domain value changes.
- Choosing an option raises one `change` event inside its form, so form-level listeners (unsaved-change tracking, filter forms that submit on change) still hear it. `submitOnChange` submits a one-control form such as a stage picker.
- Above 12 options the field becomes a searchable Combobox (`searchable` overrides this). Search ignores case and accents, every typed word must match, and `keywords` adds words such as codes. The list says when nothing matches.
- The trigger takes its name from a visible label (`htmlFor`/`id`) or `aria-label`, and passes through `aria-describedby`, `aria-invalid` and `aria-required`. The selected option is marked with a check and `aria-selected`; disabled options cannot be chosen.
- Keyboard: arrows or Enter open it, arrows move, Enter chooses, typing jumps (Select) or searches (Combobox), and Escape closes and returns focus to the trigger. When the choice was made with a pointer, focus returns without the keyboard outline.
- The popup portals into the nearest `VisualScope`, so theme, preset shape, density and overlay shadow apply. It is never wider than the screen less a small margin.

A dashboard whose only control is its reporting period uses `PeriodSelect` (`components/controls/period-select.tsx`). Each choice is an address built by the page's own query builder, so choosing one navigates straight away and keeps the page's other filters. There is no Apply. Communications and Automations use it. Filter forms with several fields keep their Apply and Reset.

### Focus indicator

Keyboard focus has one indicator everywhere: a 2px outline in `--focus-color`, drawn on the control's own outer edge (`outline-offset` 0). It follows the control's corner radius and leaves no gap of page colour. No control draws a second ring beside it. One rule in `app/globals.css` draws it for links, buttons, fields, summaries and elements with an interactive role or `tabindex="0"`. The rule sits outside every cascade layer, so a utility such as `outline-none` cannot remove it. Menu, list and option items show a highlight instead and are not matched.

- `--focus-color` is the page's own text colour in every theme and forced appearance. It is never a tenant accent, so it keeps its contrast whatever the brand. No preset changes it.
- `FOCUS_RING` (`components/class-names.ts`) applies the same declaration to a focusable element the rule does not match. `FOCUS_RING_WITHIN` puts it on the visible card or label around a visually hidden radio or checkbox.
- A control whose outline would be clipped by its container sets `--focus-offset` (for example `-2px`) rather than drawing a different outline.
- A borderless field inside a composed box (the Agent composer) marks itself `data-focus-indicator="container"`, and the box shows the outline instead.
- Focus is distinct from the other states: hover changes the background, selection uses `--selected` or a check, pressed uses `--pressed`, and an error uses the danger border. None of these uses the outline.
- `:focus-visible` keeps a pointer click from leaving the outline behind. Popups that return focus after a pointer choice return it quietly.

---

### Shared application components

Shared GildOps UI components live under `apps/web/components`.

They encode stable application-level grammar.

Examples include:

- page/layout containers;
- headers;
- navigation;
- support rails;
- common controls;
- shared surfaces;
- page patterns.

Use these before introducing another route-local implementation of the same responsibility.

`InfoPopover` (`components/controls/info-popover.tsx`) is the one info popover. It is a ghost icon button named by its `label` (what it explains, such as "About resolution performance"), built on the shared Radix popover: it opens on click, tap and keyboard, exposes its expanded state, closes on Escape and returns focus to the trigger, keeps a 44px touch target on a phone, and portals into the nearest `VisualScope`. It holds supplemental explanation only: what a figure counts, how a state is defined, where evidence comes from. It is never the only place for an instruction needed before acting, and never repeated on every row.

---

### Patterns

Patterns compose shared components into recurring task structures.

Examples:

- Workspace Home;
- Collection Header;
- Settings navigation row;
- Empty/State page;
- record identity;
- master/detail shell.

A pattern should express a recognizable user task, not merely a repeated visual shape.

---

### Archetype per surface

A surface archetype defines the **kind of task a page supports**.

Every routed application surface should have one primary archetype or be explicitly specialized.

The canonical archetypes are defined in [Surface archetypes](#surface-archetypes).

---

## Content priority and progressive disclosure

The interface shows what the person needs to decide or do now. It does not print the data model.

Do not render a title, description, status, readiness, entitlement or metadata field merely because the data provides it.

Design in this order:

```text
Actor and task
↓
Information priority (now / on request / never)
↓
Surface archetype and page geometry
↓
Visual hierarchy
↓
Interaction and state
↓
Rendered verification
```

The content test and disclosure patterns are in **Core rules** at the top of this document.

### Locked and unavailable capabilities

- A capability the organization is not entitled to may be listed once, in an aggregated and clearly labelled group, with one route to the plan view. Do not repeat a purchase action on every row.
- Unentitled, not permitted, setup required and unavailable remain distinct (see Locked / unavailable). Aggregating them for scanning does not merge their meaning.
- A capability that is not yet available is stated as unavailable. It is never presented as a production-ready paid upgrade, and an internal implementation gap is never written as a customer-facing feature description.

---

## Visual hierarchy

Visual hierarchy communicates:

- what the page is;
- what matters now;
- what belongs together;
- what can be acted on;
- what is supporting context;
- what is secondary;
- where attention should move next.

Hierarchy may use:

- position;
- spacing;
- typography;
- weight;
- contrast;
- grouping;
- density;
- color;
- motion.

Do not compensate for weak structure by adding borders around everything.

Do not compensate for weak information architecture by adding headings to every block.

Whitespace and proximity should carry grouping before decorative containers are introduced.

The person's eye should land on the current task, then the next action, then supporting detail.

- One unmistakable page identity, and one visually primary action where a primary action exists.
- Reserve accent and strong contrast for selected, active, high-priority or exceptional elements. Large or saturated does not mean important.
- Use fewer alignment edges. Peer controls and values share consistent edges, and one-off margins are not used to fix this.
- Use whitespace to clarify relationships, not to shrink the working area. Wide screens use their width for tables, split views, controls and previews.
- Replace repeated separators and nested cards with spacing and typography when they convey the same structure.
- Do not use decorative arrows, oversized icons or colour weight that implies a priority the content does not have.
- Where many equivalent choices exist, give scan aids: search, group labels, filters, counts and concise state.

F-shaped and Z-shaped reading paths are heuristics. Real workflow, content type, writing direction and viewport decide the layout.

### Colour roles and contrast

Colour is chosen by semantic role (page and surface, text, border, accent, selected, success, warning, danger, focus), using the tokens in Brand and theme. Do not hard-code a colour in a component because of what it is said to feel like.

- Common colour associations (red for urgency, green for success, blue for trust) are suggestive and vary by culture. They never replace measured contrast.
- A tenant accent never recolours success, warning or danger.
- Keep surface and accent palettes cohesive. Use a contrasting accent selectively. Do not build a control plane from several saturated accents.
- Contrast baseline is WCAG 2.2 AA: 4.5:1 for ordinary text, 3:1 for large text and for essential non-text indicators such as control boundaries, focus and selection. Check light and dark, and a representative alternative tenant accent. Do not assume a hue pairing passes.
- Colour is never the only carrier of status, selection or required attention.
- White space is not a white background. Light and dark surfaces both keep a readable spatial hierarchy.

---

## Typography

Typography uses a controlled hierarchy.

Canonical roles include:

```text
Page title
Section heading
Subheading
Body
Supporting text
Metadata
Label
Code / tabular data
```

Do not introduce arbitrary screen-specific font sizes.

A page title should look like a page title everywhere.

A section heading should not become visually equivalent to a page title merely because a route wants emphasis.

Supporting text is not automatically a subtitle.

Use the typefaces the brand system already supplies (heading, body, and a monospaced role for code and tabular figures). Do not add a font family for a section or a route. Two families is a sensible default for a coherent page, not a quota.

Choose type for legibility and function before character. Serif or sans-serif tone is a secondary consideration.

Keep an ordered scale and consistent weights and vertical rhythm. Prefer these over extra size variants.

Line length follows content role:

- sustained prose uses a narrow measure; about 45–75 characters is a starting point to test, not a limit;
- tables, forms, dashboards and operational settings do not inherit an article width.

Labels and short status text should scan without wrapping where practical. Long names wrap or truncate with their full text still reachable. Check mixed-case labels, numerals, localized text, font scaling and phone width for clipping.

---

## Page identity

Every page has one primary identity.

Page identity consists of the minimum combination required to answer:

```text
Where am I?
What am I looking at?
What can I do here?
```

The shared page-identity components own this responsibility.

**One page header.** `PageHeader` is the only page-header implementation. `WorkspaceHome`, `CollectionHeader` and `RecordHeader` are named compositions over it: each passes its page type and never draws its own title row, controls row or support-mode triggers. A page type changes only the visible title's scale, the row's vertical alignment and the space between its rows when it wraps. The space below the header belongs to the page frame (Vertical rhythm). Everything else (title-in-bar rule, `meta`, actions, support-mode order, location publishing) is shared. All three accept `meta`, the header's leading region.

### Page location contract (ADR-047)

**Status.** This is the approved target. Migration is per route (`RESOLVED_LOCATION_ROUTES` in `lib/route/page-location.ts`). Today the CRM operating pages take their location from the resolver: CRM Home, Customers and Customer detail, Relationship pipeline, Opportunities and Opportunity detail, Tasks, shared Calendar and CRM Search; so do the Settings destinations (A6) apart from Custom fields and Secrets. The Opportunity pipeline (open decision U-17), CRM configuration (Batch 3) and every other workspace still publish their own trail through `PageLocation`. A route uses exactly one of the two, never both. On a migrated route the shell resolves the location once, and the bar, the phone's Up control and the page's `h1` read that one answer; loading and refused states keep the known ancestors.

- **One location.** Every page inside the organization shell (Administration included) and Settings shows one location: its ancestors and the current page, resolved by `resolveLocation` (`lib/route/page-location.ts`) from the canonical registries. A page supplies only server-known record labels; it never writes its own ancestors.
- **Loading and missing.** A loading page keeps its known ancestors and shows the record name only once it is known. A missing, deleted or unauthorized record shows not-found inside its nearest valid ancestors, without disclosing which it was. Record data is never invented.
- **Links.** An ancestor is a link only when it is a real page the viewer may open. Grouping levels and redirect-only addresses (Settings, Library, Access, every workspace's Configuration level) are plain text. Sidebar visibility is not the link rule.
- **Levels.** Query filters are not levels; a selection with its own route is. Settings presentation groups and Platform group headings are not levels. Platform starts at "Platform".
- **Heading.** One meaningful `h1`. When the header bar shows the page, the `h1` is visually hidden; its accessible name may be longer than the breadcrumb label. Section headings stay visible. Home keeps its greeting as visible content that is not the heading.
- **Reading title.** A breadcrumb places a page in the navigation; a document title names the content being read. A long-form reading page (a Help article, a Knowledge article, a procedure, a manual) keeps its title visible above the text even when the bar also shows it, because the reader identifies, cites and returns to the document by that title. It sets `breadcrumbLabel` to say so. This applies only to the page that displays the document itself. An operational screen about a document (its editor, its history, a collection of documents) and every record, settings or collection page keep the rule above: the bar names the page and the `h1` is hidden.
- **Phone.** The hierarchical Up control goes to the last linked ancestor of the same trail and is separate from browser history.
- **Vocabulary.** Labels come from destination keys; business vocabulary is applied by key, never by matching displayed words.

---

### `WorkspaceHeader`

`WorkspaceHeader` is global application chrome.

It may own:

- persistent shell context;
- workspace-global triggers;
- global breadcrumb location where the shell requires it;
- shell-aligned controls.

It does **not** own a route's page title or route-specific description.

Do not put page-local business actions in the global workspace header.

---

### `PageHeader`

`PageHeader` owns ordinary page identity.

It supports:

- title;
- ancestor breadcrumbs;
- optional factual metadata;
- page-level actions.

It has two regions, either of which may be absent:

- **Leading context.** The visible title when the workspace bar does not already show it, and `meta`: dates, a period, a record's status, short facts, a compact summary, a page-wide presentation control such as a reporting period, or page-local view navigation such as Library's section tabs (ADR-048), so it shares a row with the page's actions instead of taking one of its own. No cards in the header, and a compact summary is not a set of metric tiles. Filters that narrow a collection stay in that collection's toolbar.
- **Trailing controls.** The page's own actions, then its support modes (Activity, Insights, Configure). An action belongs here when it acts on the whole page. An action that acts on one working surface (creating an event on a calendar, uploading into a file list) belongs to that surface's toolbar when it has one. A page may have no primary action and no header actions. Configure appears only where the page has configuration. An action already offered by another entry point on the same page is not repeated.

A header with nothing visible in either region takes no space. Its `h1` and location registration remain.

It deliberately does **not** expose a generic `description` slot.

A page should not automatically render:

```text
Title
Sentence explaining the title
```

Explanatory copy belongs only when the task actually needs explanation.

Use:

- form instructions;
- empty-state explanation;
- section-level guidance;
- warning/context;
- factual metadata;

where those concepts belong.

Do not add filler because a page feels visually empty.

---

### `CollectionHeader`

Collections and boards should expose the work surface promptly.

A Collection Header is intentionally more compact than a generic page introduction.

It may contain:

- identity;
- breadcrumbs;
- collection controls;
- primary action;
- supported page-rail triggers.

It should not become a large hero block above a table or board. Like `PageHeader`, a plain-text collection title is visually omitted when it is already published by `PageLocation`; the semantic h1 remains. This rule does not depend on workspace navigation. A distinct breadcrumb label retains the visible page heading.

---

### `RecordHeader`

A Record Header represents the identity of one canonical record.

It may expose:

- record title/name;
- concise factual status/metadata;
- breadcrumbs;
- record actions.

It should reuse the common page-identity system rather than creating a visually separate header family.

---

## Page geometry

### Page drawer layout

`components/panels/page-drawer.tsx` owns the layout of every contextual page drawer. Use `PageDrawerContent` with a direct `PageDrawerHeader` and `PageDrawerTitle`, one body, and an optional direct `PageDrawerFooter`. The shell keeps the header, navigation and footer visible while only the body scrolls. It supplies 16px body gutters even for existing callers that omit `PageDrawerBody`; feature forms must not add another outer `p-4` or `px-4 pb-4` wrapper.

**Anatomy.** Every drawer has the same regions, and a region it does not use takes no space:

- **Header**, one 48px band (`DRAWER_HEADER`), a step below the 56px workspace header it sits under: leading, Back when there is somewhere to go back to, the title (one line, truncated when long) and an optional compact `status` (a pill or count); trailing, as one tight group, contextual icon `actions`, Expand where the drawer offers it and Close at the far edge. Back, Expand and Close are 32px icon controls (`DRAWER_ICON_BUTTON`) named by their accessible name and a tooltip. The title is not repeated in the body.
- **Navigation**, only when needed: contextual tabs (`PageDrawerNavigation`, or a view's `navigation`), or the path through views once a drawer is two levels deep. It sits with the header above one divider.
- **Body** (`PageDrawerBody`): the one scroller, with 16px gutters (`DRAWER_BODY`, 24px at the end so the last line clears the footer), the density's page gap (`--page-gap`) between sections and the slim 4px scrollbar the sidebar uses.
- **Footer** (`PageDrawerFooter`): persistent actions above one divider, 12px padding (`DRAWER_FOOTER`, plus a phone's home-indicator inset where no phone bar stands beneath it), reachable without scrolling.

**Size.** A drawer names the width it prefers (`size`): compact 360px, standard 448px (the default, every existing drawer), wide 640px or expanded 800px. The rail host decides what fits (`components/panels/drawer-geometry.ts`, read by `PagePanel`), measuring the content area the sidebar and a docked Agent leave. The page beside a drawer should stay useful: at its own size a docked drawer aims to leave the page 640px (`PREFERRED_PAGE_WIDTH`), enough for an ordinary collection to keep its rows and a one-line toolbar. That is a target the geometry works toward, not a minimum width any page is given.

| Screen | Presentation |
| --- | --- |
| Desktop (1280px and wider) | Docked beside the page. When the drawer at its width would leave the page under 640px and the sidebar is expanded, the sidebar collapses to its icon rail while drawers are open (below). Otherwise the drawer narrows toward 360px to leave the page 640px; a width the person dragged to is kept while the page still has 480px. Narrower than that, it overlays the page from the right edge of the content area |
| Tablet (768–1279px) | Overlays the page from the right, at its preferred width or the content area's, whichever is narrower |
| Phone (below 768px) | A sheet from the bottom, above the phone bar or the open keyboard; a drawer may ask for fullscreen (`phone="fullscreen"`), which fills the area between the header and the phone bar |
| Expanded (any screen) | Covers the whole content area beneath the header, beside the sidebar and a docked Agent; on a phone, fullscreen. The page beneath is inert until the drawer is restored |

**The sidebar gives way while a drawer needs the room.** Before a drawer docks where it would leave the page under 640px, the rail asks whether collapsing an expanded desktop sidebar to its icon rail (232px more for the page) lets it dock; if so, the sidebar collapses through its own temporary hold (`holdCollapsed` in `components/ui/sidebar.tsx`), never through the saved desktop preference. The collapse lasts while any page drawer is open, including moving between a drawer's views or from one drawer to the next, and ends when the last one closes: the sidebar then shows the person's own choice again. A sidebar the person had collapsed is never expanded. If the person toggles the sidebar while a drawer holds it, that choice is saved as any toggle is and the drawer does not collapse it again; closing changes nothing. The decision is taken only while no collapse is held, so the room a collapse frees never starts another decision, and the drawer is sized for that room from its first frame rather than growing while the sidebar animates. A drawer never grows past the width it asked for because more room appeared. Tablet and phone sidebars are not involved.

**Every drawer can be resized; Expand is opt-in.** Every page drawer has a handle on its leading edge (the same `ResizeHandle` Agent uses) on a tablet or desktop: drag it, or focus it and use the arrow keys, Home and End; a double click or Enter restores the preferred size. A phone sheet or fullscreen drawer has no handle. `resizable={false}` turns the handle off only for a justified exception, carrying a `drawer-resize-allow: <reason>` comment on the line above; no drawer uses it today. The width holds while the drawer is open. Every drawer in a feature also passes its own `widthKey`, which remembers the width in this browser, as Agent's width is remembered; no database setting is involved. The key is a stable, semantic name for the kind of drawer — `crm.contact.preview`, `finance.invoice.preview`, `work.configuration` — never its title or a record id, and it is stored under the account's one-way digest (`accountPreferenceScope`, the same digest that names the navigation override cookie), so two accounts in one browser keep their own widths and nothing stored names the account. A stored width that is missing, unreadable or outside 320–960px is ignored; restoring the preferred size forgets it; Expand is never stored as a width; a shell that names no account remembers nothing. `expandable` adds Expand to the header; Restore returns to the width before. Neither remounts the content, so form input, scroll, selection, the current view and focus stay as they were. On a phone, a drawer that is already fullscreen offers no Expand. Every Configure panel (`ConfigureRegistrar`) is expandable under its `<area>.configuration` key; Work settings opens wide. The contact and invoice inspectors open standard and expandable, and fill a phone's screen under its header. A source guard (`workspace-shell.test.ts`) fails when a drawer in `features/` has no `widthKey`, reuses another drawer's key, or turns resizing off without a reason.

**Choosing a drawer's presentation.** Decide from the task, not from the space available:

| Choice | Use it for | Example |
| --- | --- | --- |
| `size="compact"` | One or two fields, a quick confirmation with a reason | Add to a calling list |
| `size="standard"` (default) | Quick forms, record inspectors, most Configure panels | Call wrap-up, contact preview, invoice preview |
| `size="wide"` | Content that needs width to read: side-by-side fields, multi-column settings, document previews | Work settings |
| `size="expanded"` | Explicit opt-in for a document or editor that is unusable narrower | A document editor |
| `widthKey` | Every drawer: a stable, semantic name for the kind of drawer, so its resized width is remembered | `ai.agent.create`, `crm.contact.preview` |
| `resizable={false}` | A justified exception only, with a `drawer-resize-allow:` reason; resizing is the default | None today |
| `expandable` | A drawer whose content sometimes needs the whole content area | Record inspectors, Configure panels |
| `phone="sheet"` (default) | Short contextual tasks that leave the page in view | Wrap-up, add an action |
| `phone="fullscreen"` | Record inspectors and anything long enough to scroll | Contact and invoice inspectors |
| `PageDrawerView` | A task with levels the person moves down and back up | Contact, then Call |
| Header `actions` | Icon actions about the whole drawer, before Expand and Close | Copy link, Open in new tab |
| Footer actions | The task's own actions, through `PageDrawerActions` (below) | Cancel and Save changes |

**Going deeper stays in one drawer.** A drawer whose task has levels (settings, then one calendar, then its synchronization; a contact, then calling them) declares each level as a `PageDrawerView` child of `PageDrawerContent`, with its own `title`, optional `status`, `actions`, `navigation` and `footer`. `usePageDrawerViews()` moves between them: `push` goes one level deeper, `back` returns one, and `goTo` returns to an earlier level from the path. One drawer is visible throughout; the header's Back returns one level and Close leaves the whole drawer. Views on the path stay mounted but hidden, so their input and selection are kept and their controls are not reachable twice; Back restores the earlier view's scroll position and focus. `initialView` opens a drawer directly at a view or a path of views. Independent drawers still stack (the newest shows); views are not a routing system and never change the address. The contact preview's Call is a view: Back returns to the contact.

**Footer actions.** `PageDrawerActions` (inside `PageDrawerFooter`, or as a view's `footer`) arranges a footer by meaning: `utility` actions about the drawer's subject itself (Download PDF, Send invoice) at the leading edge; the task's `secondary` actions, then its one `primary`, grouped at the trailing edge, so the primary always ends the row and a lone primary sits at the trailing edge too. In a phone-narrow drawer each action fills its share of the width — secondary and primary side by side when both fit, stacked when they do not — at the default button size, so touch targets stay usable and the filled primary stays identifiable. Contact: `secondary` Open full record, `primary` Call. Invoice: `utility` Download PDF and Send invoice, `secondary` Open Work record, `primary` Record payment. Editing: `secondary` Cancel, `primary` Save changes. Existing footers keep their order until they are moved onto `PageDrawerActions` one by one, with their actions' meaning checked rather than reversed wholesale.

Use an explicit `PageDrawerBody` when body layout needs customization. Its standard padding is the default; `padding="none"` is reserved for a contained full-width surface such as a preview. Put field-group spacing inside the body. Place primary and cancel actions in the footer for focused creation; associate a footer submit button with its form using a unique form id. Drawers keep their own nonmodal docking, stack, Escape dismissal and focus-return behavior. Do not invent route-specific drawers or horizontal overflow to fit content.

The footer must be a direct child of `PageDrawerContent`, outside the scrolling form. Use React `useId` for the form association so multiple drawers on one page do not share an id. Do not put `PageDrawerFooter` inside a feature form: that prevents the shell from keeping actions visible. Catalogue and Plan forms follow this contract alongside tenant creation forms.

```tsx
<PageDrawerContent>
  <PageDrawerHeader><PageDrawerTitle>New form</PageDrawerTitle></PageDrawerHeader>
  <PageDrawerBody>
    <form id={formId} action={createAction} className="space-y-4">
      {/* Shared field controls and validation */}
    </form>
  </PageDrawerBody>
  <PageDrawerFooter>
    <PageDrawerActions
      secondary={<PageDrawerClose asChild><Button type="button" tone="secondary">Cancel</Button></PageDrawerClose>}
      primary={<Button type="submit" form={formId}>Create form</Button>}
    />
  </PageDrawerFooter>
</PageDrawerContent>
```

A record inspector, expandable, with a level beneath it:

```tsx
<PageDrawer open onOpenChange={onOpenChange} expandable phone="fullscreen" widthKey="crm.contact.preview">
  <PageDrawerContent>
    <PageDrawerView name="preview" title={contact.name} status={archivedPill}
      footer={<PageDrawerActions secondary={<OpenFullRecord />} primary={<CallButton />} />}>
      {/* Identity, then related sections; a section's own action sits at the end of its heading. */}
    </PageDrawerView>
    <PageDrawerView name="call" title={`Call ${contact.name}`}>{/* push('call') from CallButton */}</PageDrawerView>
  </PageDrawerContent>
</PageDrawer>
```

**Unsaved changes in a drawer are opt-in, per form.** An editing form reports whether it differs from what it opened with by calling `usePageDrawerUnsavedChanges(dirty)`, usually with `useFormDirty()` from `components/controls/use-form-dirty.ts`. Each form is tracked on its own: a clean form, a form that unmounts and a form that saves never clear another form's changes. While any form is changed, the close control, Escape, `PageDrawerClose`, `usePageDrawerClose()`, pressing the open support mode's trigger and switching to another support mode ask "Discard unsaved changes?" first, and act at once when nothing is changed; Back asks only about the view it leaves. A drawer that Agent or Activity covers keeps its draft. The confirmation is the shared Dialog: Keep editing returns focus to where it was in the drawer, Escape closes only the confirmation, and Discard closes the drawer and returns focus to what opened it. An owner closing the drawer after a successful save is never asked. Such a form also keeps Escape working when a submit has left focus on the page body. Drawers that do not opt in — inspection panels, previews, Studio workbench panes — close exactly as before. A refused save keeps what was typed: a drawer form submits through a transition rather than `<form action>`, because React resets an action form after every completed action, refusals included, and moves focus to the refusal. `useDrawerFormSubmit` (`components/controls/use-drawer-form-submit.ts`) owns that lifecycle, single submission and the pending state its footer button reads. Customer fields, New customer, opportunities, follow-ups and call wrap-up use it; a read-only follow-up keeps no footer actions. The drawer does not intercept leaving the page: in-page links, browser Back and the workspace switcher are outside its reach, and a form that must survive them keeps its own draft recovery.

**A drawer is not the default container.** A task smaller than its drawer moves to the surface it needs, and the drawer's entry point goes with it:

- **Dialog** (the shared `Dialog` re-exported from `components/controls/confirm-submit.tsx`) for one consequential decision or a short focused entry: a Marketing campaign status change ("Activate campaign?") and Team's Add member (invite by email or add an existing account). A dialog opened from an ordinary button, not a `DialogTrigger`, remembers that button and returns focus to it on close, because Radix returns focus only to its own trigger. A refusal stays in the dialog. Add member keeps the invite form's truthful delivery result and copy-link fallback inside the dialog.
- **Popover** for a small, passing choice tied to one control: Home's Customize.
- **Page section** when every part of the drawer was about the page it opened from: a Studio form's Sharing (links, website, portal, embed and Used by) sits under the editor as `#sharing`, and the toolbar's Sharing link jumps to it.
- **Edit in place** for a record whose row already shows every field: a price item is added and edited in its row of the price book. One row is open at a time, Escape and Cancel discard that row, a refusal keeps the typed values and focuses the reason, and leaving the page with an open, changed row asks first (`useUnsavedChanges`, `components/controls/use-unsaved-changes.ts`). That hook is the one page-level guard: while a page's draft is changed it asks before a link leaves the page, lets the browser ask on reload, closing the tab or leaving the site, and asks before browser Back or Forward leaves the page where the browser lets a page cancel that move (the Navigation API, in Chromium-based browsers today). Where it cannot, Back leaves without asking; no fake history entries are added to stop it. Back and Forward between addresses of the same page, such as a phone's steps, are the page's own and never ask. Each save is one write through the existing action; there is no list-wide save.

Drawers stay for creating or editing a record in context where the page behind still helps; those follow the contract above.

**Support drawers use the same chrome.** Activity, Insights and Configure use the same 48px header, 32px icon controls, resize handle and Expand/Restore arrangement as record inspectors. Support drawers default to standard, resizable, expandable and fullscreen under the application header on phones. Their width keys describe the subject (`crm.contacts.insights`, `work.configuration`), with `support.<mode>` as the generic fallback. Use compact icon links for header destinations; task actions belong in the footer.

**Contextual and global Activity are one feed.** A page may supply `SupportRegistrar activityContext` to connect its Activity trigger to the organization feed, retaining its existing content only as a fallback for shells without that feed. Contacts supplies the validated `customers` scope, which only narrows the already authorized event families. Global Activity retains independent rail state and desktop overlay presentation, but shares `DrawerHeaderBar` and `ResizeHandle`, with account-scoped `organization.activity` widths. Its header names the context. Back returns to a covered inspector when one exists, otherwise to all Activity; Close returns focus to the entry point. Clearing a filter opens the whole feed. Opening Activity covers rather than discards a page draft. Expanded Activity and phone fullscreen Activity make the covered canvas inert. This does not remove page Activity controls or restructure either page header.

### Choosing a container: dialog, drawer, full page or inline

Finance applies this contract first; every workspace follows it.

- **Dialog: a focused action.** Adding a quoted line, issuing an invoice, recording a payment or correction, a small settings change, an explicit confirmation, and adding a price item when the row editor is not enough. Dialogs have a clear title, managed focus, predictable Escape and close, unsaved-input protection when input matters, footer actions visible at every width, and server-validated outcomes. Use the shared `GuardedDialog` and the transaction grammar (`components/patterns/transaction-review.tsx`).
- **Drawer: inspection beside the current page.** Previewing an invoice from a collection, payment or financial history, read-only transaction metadata, related contact or Work context. A drawer is secondary to its page, read-oriented, and never a competing editor or a second source of financial truth: it links its record's authoritative page as **Open full record**, and actions open their approved dialog rather than a form inside it. When the shell allows, its open state is in the address (`?invoice=` on Invoices) so Back and Forward work and closing keeps the collection's search, filters, sort and page; focus returns to the control that opened it. Every read is re-authorized; an inaccessible record is not rendered.
- **Full page: extensive work.** Catalog administration over many records, detailed reporting, later quote composition or subscription management, and multi-step configuration that needs context.
- **Inline editor: local, reversible changes.** Simple, bounded row edits such as a price item; do not force a dialog where an accessible inline editor already fits.

Contextual workspace configuration follows the Configure rail and `PageDrawer` form contract
above: a bounded settings form may stay beside the page it configures and may share its content
with a full settings page. This does not turn a financial record inspector into another editor.
Administration's provider-account and catalogue settings use this pattern.

Menus select an action or destination; they do not contain long forms or hide an active blocker.
A wizard is appropriate only when later choices depend on earlier ones and the flow preserves a
reviewable draft. Do not divide an ordinary settings form or a repeat-safe server operation into
invented steps. Irreversible or account-affecting commands use the shared confirmation dialog,
name the target and consequence, and submit only after confirmation. Ordinary reversible settings
save directly with inline validation and toast feedback.

Studio previews, editors and Studio Home: [docs/surfaces/studio.md](surfaces/studio.md#website-previews-and-editors).

A visual preview or canvas is not a card. `PreviewFrame` (`components/display/preview-frame.tsx`) is the one viewport primitive: it renders an experience at a reference width in an isolated document and draws its own edge (`data-slot="preview-frame"`), one border with the Appearance radius and border strength, hugging the scaled viewport. Callers place it and never style its edge, and nothing inside it inherits the operator's Appearance. Large previews open it in `PreviewSurface`; thumbnails and canvases place it in their existing panel.

Page geometry is semantic.

Use the shared page container rather than route-local arbitrary widths.

The canonical width modes are:

### Fluid

For surfaces whose work area benefits from available width.

Examples:

- tables;
- boards;
- dashboards;
- scheduling;
- master/detail;
- operational consoles;
- Platform administration collections.

### Form

For focused creation or editing tasks.

The goal is readable labels, fields and validation—not an artificially narrow mobile-like column.

### Reading

For prose-heavy or linear review tasks where line length materially affects comprehension.

Routes should choose the correct semantic mode.

Avoid route-level:

```text
max-w-md
max-w-xl
max-w-2xl
```

unless the local element itself, rather than the page, has a legitimate width requirement.

---

## Vertical rhythm

Vertical spacing is part of the system, not route decoration.

The old pattern of every page manually choosing unrelated `mt-*`, `mb-*`, `gap-*` values produces inconsistent hierarchy.

The canonical model is based on **relationships**:

```text
Page identity
↓
Page-local navigation / toolbar when present
↓
Primary content

Section heading
↓
Section body

Section
↓
Next peer section

Toolbar
↓
Collection

Field group
↓
Next field group
```

Shared layout/pattern components should own these common relationships.

Route-local spacing is reserved for exceptional internal composition.

Do not solve a shared rhythm problem by repeating the same utility class in dozens of pages.

**One owner for every space.** A parent owns the space between its children; a component owns only its internal geometry. No component carries an outer margin by default, and no parent cancels a child's margin to fix the rhythm.

- **The page frame owns the space between regions.** `AppPage`'s direct children are the page's regions: header, local navigation, toolbar, sections and the working surface. The frame stacks them one `--page-gap` apart, and none of them sets an outer margin of its own. A layout that wraps `AppPage` (`SettingsPageFrame`, `WorkspaceHome`) passes its children straight through as regions.
- **Display density sets the gap.** `--page-gap` is 1rem by default, 0.75rem at compact and 1.5rem at comfortable (`designProperties`). Personal density, a surface's own working density and responsive geometry stay separate settings.
- **A region owns what is inside it.** A collection toolbar spaces its scopes, search and chips; a calendar spaces its control band and board; a section spaces its heading and body. That inner spacing is the region's, not the page's. A heading that introduces content is part of that content's region, never a region of its own.
- **Height-constrained surfaces.** A calendar, board, inbox or editor that fills the remaining height uses `AppPage fill`. The frame takes the canvas's height and the working surface fills the rest and scrolls inside itself. No other page fills.
- **Empty regions take no space.** A region with nothing to show is not rendered. A page header with nothing visible stays in the page for its `h1` and location, but out of the flow, so the first region starts where the header would have.
- **Exceptions.** A specialized composition keeps local geometry where the layout itself is the content (a board's columns, a dashboard's grid, an editor's panes), and may use its own borders and grids inside its region.

---

### Section rhythm

A semantic `Section` represents a meaningful peer region of a page.

Its parent owns the relationship to adjacent peer sections: on a page, the frame's gap. `Section` itself draws only its rule, the space beneath the rule and its type scale.

A page should not choose among arbitrary `mt-6`, `mt-8`, and `mt-10` values merely because each route was authored independently.

Variants are allowed only when they represent a real semantic difference, such as:

- compact;
- standard;
- separated/emphasized.

Use a small named vocabulary rather than raw spacing variation.

---

## Navigation model

Which destinations exist and how they are grouped is owned by `docs/product.md` → *Workspace navigation* (ADR-046). This section owns how that hierarchy is presented.

Home, Search and Library form one cluster at the top of the sidebar at every depth. Below it, the organization level draws the workspace directory; an entered workspace draws, in its place, its workspace heading (ADR-049: its icon and name as an identity row that is never a selected page, followed by the explicit Gauge Dashboard destination only when the member may operate it; ADR-063: the heading is a menu button, named "{workspace}, switch workspace", whose menu lists the directory's workspaces with the current one checked and opens the chosen one's Dashboard; with no other workspace it stays a plain heading), its operating destinations and, only where it has configuration pages that are not destinations themselves, a Configuration branch. Home is the way back to the directory; no separate back row is drawn. Contacts owns relationship-stage and contact-field editors; Pipeline owns opportunity-stage editors. Their existing addresses select their owning destination. Empty Pipeline carries one configuration action. A configuration address names the destination that edits it (`CONFIG_TARGETS[].destination`), so that destination stays selected there and the sidebar draws no separate branch for it. Settings keeps its own contextual sidebar and account-menu entry; Platform Administration keeps its separate navigation.

The unified layout (ADR-056; a personal choice, ADR-063) draws, below the same primary cluster, each operating workspace as one `NavRow` group: the heading row is the workspace's icon and name linking to its Dashboard (selected only on the Dashboard itself), a separate chevron expands and collapses its pages, and its Settings follows its pages as a sub-group that discloses rather than links. The group owning the current address opens on arrival, including on record and contextual pages with no row of their own; leaving a group never closes it. A divider sets Studio and Settings apart, then Administration. On the collapsed rail each heading is its icon with a tooltip, and on a phone the Menu sheet draws the same groups. Studio and Administration keep the entered-context presentation above (heading row with the switcher, divider, Home to leave).

Navigation glyphs have one owner, `components/navigation/navigation-icons.ts`, keyed by the projection's own keys and read by the sidebar, the collapsed rail, the phone Menu, Dashboard cards and destination shortcuts. Each glyph is chosen for what the destination is, and destinations that can be on screen together never share one; the few deliberate repeats are listed beside the map with their reason. The continuous layout's headings and selected rows (ADR-064, preview) are described in [docs/surfaces/shell.md](surfaces/shell.md).

Workspace switching presents one list in three places (`workspaceSwitcher`): the heading's menu opens below the heading in the sidebar and to the right of the collapsed rail, where the heading's glyph is the trigger with the same accessible name; on a phone the page-location menu adds a labelled Workspaces group after the current workspace's pages, inside a workspace only. Escape closes the menu and returns focus to its trigger. The layout is resolved on the server before the first paint, so preference loading never changes the sidebar's shape after load. Layout choices (Settings › Display › Sidebar navigation and the first-run setup) are radio cards, each with an inert sample drawn by `OrgNav` from the person's own projection at the same address, so the samples differ only in arrangement. The account menu carries no layout choice; it opens Settings (ADR-068).

**Sidebar row geometry (ADR-068).** A navigation row's drawn box is exactly its hit area: one continuous rectangle that the row's own link or button receives, with the pointer cursor and hover state over every part of it, in every layout, width, density, scheme and rail state. No heading, separator, rail edge or decorative element overlaps a row. A label hidden on the icon rail is visually hidden (`sr-only`, no box), never transparent or pulled over a neighbour by a negative margin; it still names its group. Group separators are spacing and a rule between groups, never drawn over a row. Hover and the selected style change colour and weight only, never a row's position or size. Independent row actions keep their own hit areas. A temporary collapse for a drawer changes what is drawn, never the person's saved sidebar state. `tests/browser/design/sidebar-geometry.spec.ts` checks this with real pointer hit tests.

## Workspace navigation

Workspaces group operating destinations and configuration by canonical ownership. Each workspace Home remains an operational dashboard. Desktop, tablet and phone consume the same authorized hierarchy, and record and detail routes retain their workspace context. Legacy workspace Calendar doors redirect into the shared Calendar with workspace filter context (ADR-052).

### Header composition

The entered-workspace sidebar, with its phone sheet and page-location menu, is the one persistent workspace navigation (ADR-048). The page header owns page identity, the page's business actions, its page-support modes (Activity, Insights, Configure, always last) and page-local view controls; it never reproduces the workspace's destination list. `HeaderControls` is only the action row: actions stay right-aligned and wrap on a narrow canvas. Page-local view controls stay in the page: list or board, dispatch mode, attention categories, invoice filters, inbox queue filters, periods and record sub-views. They are not workspace navigation.

The organization header carries no Calendar shortcut (ADR-050). Calendar is a shared primary destination, with contextual workspace links and previews targeting its filtered canonical route (ADR-052). Native event creation explicitly chooses workspace provenance. No notification control is shown until an operator notification read model exists.

The organization header holds the navigation toggle, the page's location and Agent, at every width. It has no slot for another control: on a phone each one takes its width from the page's name. A shortcut to a page belongs in Settings or the account menu, and a warning in Home's Needs attention.

Inside an entered workspace the heading row is set apart from the workspace's pages by typography and a divider, in the full and the collapsed sidebar, so a page that shares the workspace's glyph (CRM and Customers, Communications and Dialer, Marketing and Campaigns) never reads as the same row. Workspace glyphs use the same dimensions and alignment as ordinary sidebar rows, without a separate tile (ADR-048, amended 2026-10-21); the selected state is the shared sidebar one.

Sidebar destinations and configuration, by workspace: [docs/surfaces/shell.md](surfaces/shell.md#sidebar-destinations-and-configuration-by-workspace).

### Workspace Home

Work Dashboard, Dispatch, Work creation, Work items and the Work record: [docs/surfaces/work.md](surfaces/work.md#work-dashboard).

Communications Home and Dialer: [docs/surfaces/communications.md](surfaces/communications.md#communications-home).

**Charts.** `components/charts` is the one chart family for every workspace: line, vertical and horizontal bars, stacked bars and donut over measured SVG, drawn from the data contract in `lib/chart-model.ts`. A chart never queries; it draws supplied values and shows each value's exact label in its tooltip and table. A presentation menu offers only presentations valid for the data's shape (time series: line, bars, table; categorical totals: horizontal bars, vertical bars, table; composition: stacked bar, donut only for one series of known non-negative parts, table), and every presentation shows the same values. One chart holds one currency; several currencies are separate datasets chosen with a Currency control, never one total. Sparse dates are spaced by real time. Unknown values read Unknown, never zero; negative values fall below a marked zero line. Each chart names its period and unit, is one keyboard focus stop (arrows read values aloud, Enter opens an authorized drilldown, Escape hides the tooltip), and offers View as table. Series use the organization palette's theme-adjusted tokens, with dash patterns, markers and hatching so colour is never the only cue; semantic status colours keep their meaning. There is no animation. Empty, loading and unavailable states are distinct and never show sample values.

**Customizable workspace Dashboards.** A workspace Dashboard may register widgets on the shared layout grid (`components/dashboard`). The grid is measured on the dashboard's own container: 12 columns from 64rem, 6 from 40rem, one below, so the sidebar or an open drawer changes it as a smaller window would. Widths are a widget's allowed spans (3, 4, 6, 8 or 12); at 6 columns a widget is half or full width, dense charts full; on a phone every widget is full width in reading order. Rows pack in order and the last widget in a row widens to close it, so there are no gaps or overlaps. In normal use nothing is draggable. Customize dashboard opens an explicit editing state: a toolbar (Reset to default, Cancel, Save changes, hidden widgets to show again) and per-widget controls (drag handle, Earlier/Later, width minus/plus, height, density, Hide for secondary widgets, and each chart's own presentation menu); a resize handle drags in snapped columns, and arrow keys on it, or the width buttons, do the same through the same layout functions. Phones keep Earlier/Later and display choices, without drag or resize handles. Layouts are personal per person, organization and workspace (`docs/data.md`), saved only on Save, refused on a stale revision, and reset by removing the override. A layout never grants a widget: widgets the viewer may not read are not computed or shown, and the remaining widgets close the space.

Dashboard pages fill the available workspace height beneath the shell header, retaining normal page scrolling when content is longer. Overview tiles and one-line all-clear states keep their content height; panel rows share the remaining height and have a viewport-responsive minimum footprint even when empty. CRM, Work, Finance, Communications, Marketing and Support use this shared dashboard geometry (`components/dashboard/dashboard.css`). A widget declared content-sized (`sizing: 'content'`, drawn with `data-widget-sizing="content"`) keeps its content height with no minimum footprint, even beside a taller widget in its row; one sized to its row (`sizing: 'row'`, the organization Dashboard's workspace cards) reserves no minimum either and matches the tallest widget in its row, so their contents line up; a grid with no growing row packs its rows at the top; organization Home declares every panel this way (docs/surfaces/home.md). Panel bodies stretch with their containers, so empty states occupy the usable panel area. Compact, standard and tall chart states reserve the corresponding plot height for empty, loading and unavailable data as well as ready data. Phone layouts keep their reading order and smaller panel minimums; no content is clipped to force a dashboard into one screen. Permission filtering and Finance's first-run chart visibility still apply.

Finance Dashboard and transactions: [docs/surfaces/finance.md](surfaces/finance.md#finance-dashboard).

Support Home, and the Marketing, Support and AI Home routes and icons: [docs/surfaces/support.md](surfaces/support.md#support-home).

AI Home: [docs/surfaces/ai.md](surfaces/ai.md#ai-home).

CRM Home, Opportunities, CRM Dashboard, Calendar and the contact record: [docs/surfaces/crm.md](surfaces/crm.md#crm-home).

A Workspace Home is its workspace's parent destination; inside the entered workspace it is reached from the workspace heading (ADR-047). It may also link to destinations in other workspaces without becoming their parent.

It answers:

> What matters in this workspace, and where can I go from here?

It may contain:

- concise operational summary;
- relevant status/KPIs;
- recent/urgent items;
- primary next actions;
- direct links into child surfaces;
- contextual Activity / Insights / Configure where valid.

A Workspace Home is not a giant dashboard by default.

Every card or metric must serve navigation, awareness or action.

---

## Organization Home

Organization Home is cross-workspace.

Settings → Features: [docs/surfaces/settings.md](surfaces/settings.md#settings--features).

Global Home, Needs attention, Business performance, Customize, Quick actions and the header setup status: [docs/surfaces/home.md](surfaces/home.md#global-home).

It may surface important facts from several domains.

It does not become their owner.

Organization Home should prioritize:

- current operational state;
- work requiring attention;
- business-level shortcuts;
- launch/setup/readiness when relevant.

It should not replicate every workspace dashboard.

---

## Library navigation

Moved to [docs/surfaces/shell.md](surfaces/shell.md#library-navigation).

---

## Administration navigation

Moved to [docs/surfaces/shell.md](surfaces/shell.md#administration-navigation).

---

## Responsive navigation

Information architecture remains stable across viewport classes.

Presentation changes.

Canonical behavior:

### Phone

The header shows contextual page location on the left and Menu on the right. There is no persistent bottom navigation. Business destinations use the same authorized workspace hierarchy inside the sidebar Sheet; organization switching stays in its header. Agent sits in the header beside Menu, as on every width.

The Menu renders the same projected hierarchy used by desktop navigation.

Do not maintain a separate lossy “phone navigation” information architecture.

### Tablet

Use an icon-focused/collapsed rail or equivalent compact shell while preserving the same navigation hierarchy.

A closed sidebar is hidden unless this browser chose its icons (Settings › Display, ADR-081): on a desktop it lies under the page, which slides over it and back, its contents unchanged; on a tablet it opens over the page. The rest of this section describes the icons choice. From 768 to 1279 px the sidebar is then the icon rail by default, whatever the desktop preference, and names its items as tooltips. The header toggle expands it as a temporary overlay: the page keeps its rail-width layout beneath a dimmed backdrop, focus moves into the navigation, and Escape, the visible Close navigation control, a click on the backdrop, choosing a destination or leaving the tablet width close it, returning focus to the toggle where the person closed it. The overlay is never saved. Its destinations, workspace heading and Configuration group are the same projection as at desktop, so a configuration-only member sees exactly what the desktop sidebar offers them.

### Desktop

Use the persistent sidebar and higher-density page layouts.

From 1280 px the sidebar docks, expanded unless the person collapsed it. That explicit desktop choice is kept in the `sidebar_state` cookie and read on the server. A page drawer that needs the room may collapse an expanded sidebar while drawers are open (see Page drawer layout); that collapse is temporary, never written to the cookie, and gives way to the person's own toggle. A `sidebar_viewport` cookie records the viewport class the browser last reported, so a reload renders the matching layout without an expanded-then-collapsed flash. The sign-in screens record it too, so the first workspace page after signing in already matches the device. A browser that reaches a workspace with no recorded class (a session kept from before, or cookies cleared), or from a different class of device, renders the desktop layout until it reports its width. Neither cookie holds account information.

---

## Breadcrumbs and back navigation

Breadcrumbs describe hierarchy/location.

A back control describes the user's task escape or return path.

They are not interchangeable.

Use breadcrumbs when the page sits in a meaningful navigable hierarchy.

Use Back when a focused task or mobile context benefits from an explicit return control.

Do not show the current title twice merely because both a header and breadcrumb can render text.

On narrow layouts where breadcrumbs disappear, preserve enough page identity and return context to avoid disorientation.

---

## Local navigation

Local navigation represents sibling views within one owned surface/scope.

Use the shared local-navigation grammar.

Examples:

```text
Access
  Members
  Invitations
  Roles

Account
  Profile
  Security & sign-in

Connections
  Connected
  Browse apps
  other real sibling views
```

Do not build a different tab/navigation component for every domain.

One local navigation component may be wrapped by domain-specific components that define:

- labels;
- URLs;
- visibility;
- ownership.

Presentation and behavior remain shared.

---

## Navigation vs actions

Navigation changes location or view.

Actions perform or initiate work.

Controls that look the same should behave the same.

Do not style:

- links;
- mutations;
- disclosure toggles;
- modal/sheet triggers;

as interchangeable controls without a clear interaction distinction.

Examples:

```text
Customers       → navigation
New customer    → action
Platform group  → disclosure within system navigation
Configure       → page-support trigger
```

---

## Page support rail

The page-support rail hosts contextual secondary tools.

The canonical support-mode order is:

```text
Activity
Insights
Configure
```

A page renders only modes for which it has a real source.

---

### Activity

Global organization Activity opens from the account menu and is distinct from page-support Activity (ADR-053). It uses the existing nonmodal overlay and phone-sheet geometry, retains page drafts, uses the same rail owner for last-opened arbitration with Agent and returns focus to the account menu (a phone's Menu) on closing. Its history contains authorized record links, times and actor names, with bounded loading and explicit empty/unavailable states; it has no unread badge.

Activity shows relevant historical/current events for the page context.

Do not create an Activity trigger whose panel has no canonical event source.

---

### Help

Help for this page is an account menu row, never a page-support mode (ADR-070). No page header carries a Help control, and no page registers articles: a page's Help is found from its resolved location.

Activity and Help are one secondary utility: opening one replaces the other in the footprint they share with page drawers, and either follows last-opened arbitration with Agent. Help uses the global utility frame (nonmodal overlay, phone fullscreen beneath the application header, remembered width under `organization.help`, Escape and Close returning focus to its control). It stays mounted after its first open, so a search or an article being read is still there when it is shown again.

The panel has two views. **The page's articles:** the header names the page (*Help for Contacts*, or *Help & documentation* where there is none), with All help and Close; the body is a search field, then the page's articles with no heading of their own, then *More in {workspace}*, and *Getting started* only when nothing else applies. Search covers all of Help, preferring the page's articles on an equal match, with one empty state that offers Contact GildOps Support. **Reading:** Back (to the previous article, then to the results with the search and scroll position kept), the article title in the header, its summary, Open the feature (only when the member may), Open full page, the text with its headings beneath the panel's own, related articles and the date it was last reviewed. Links between articles stay in the panel. Leaving the page is always an ordinary link, so unsaved-changes and active-call rules apply. While the list is on show it follows the page; an article being read is never replaced.

---

### Insights

Insights shows contextual analysis.

It may summarize reporting data or link to deeper Insights routes.

It does not create a second analytical source.

---

### Configure

Configure exposes page/workspace-owned configuration.

Support's Configure panel: [docs/surfaces/support.md](surfaces/support.md#support-configure-panel).

Where configuration belongs to Settings, Configure should link or transition to the authoritative Settings destination rather than create duplicate settings.

Workspace Configure doors, Configuration rows and old configuration addresses: [docs/surfaces/shell.md](surfaces/shell.md#workspace-configure-doors).

---

### Agent

The Agent is not a page-support mode.

It is workspace-global assistance.

Agent and page-support rail are independent panels.

They may share shell behavior but not conceptual ownership.

Agent rail layout and composer: [docs/surfaces/shell.md](surfaces/shell.md#agent-rail).

---

## Panel behavior

Panels should preserve context rather than unnecessarily replacing the page.

Desktop behavior may dock panels beside content when geometry permits.

Mid-width layouts may overlay from the right.

Phone layouts may use a bottom or full-height sheet appropriate to the task.

Do not:

- dim the entire application for persistent supporting tools unless the interaction is modal;
- use arbitrary route-specific margins to align panel geometry;
- allow a panel to obscure persistent phone navigation without accounting for it.

Shell geometry is shared infrastructure.

---

## Surface archetypes

Every real routed surface should map to one primary archetype.

A route may compose secondary patterns.

If none fits, classify it as specialized and justify the new behavior before introducing another shared archetype.

---

### A1 — Workspace Home

Purpose:

> Summarize one workspace and route into its real operating surfaces.

Typical content:

- status;
- high-value metrics;
- urgent/recent work;
- child-surface links;
- primary next actions.

Avoid:

- repeating every child screen;
- generic card grids with no action;
- a second “Overview” destination.

Composition: a workspace Dashboard is `WorkspaceHome` with `location` (the resolver names it, ADR-047), never its own `AppPage` and `PageHeader` or a title of its own. A multi-view workspace component (Support, Marketing) passes `location` for its Dashboard view. A fact is stated once and an entry point appears once; a summary and an attention item about the same concern open the same destination, and that destination is the step that resolves it. `tests/architecture/static/composition-ownership.test.ts` enforces this.

---

### A2 — Collection

Purpose:

> Find, filter, scan and open many records.

Typical composition:

```text
Collection identity
Toolbar / search / filters / views / primary action
Collection body
Pagination or bounded loading
States
```

Representations may include:

- table;
- list;
- cards;
- board;
- map;

when the data/task justifies them.

A representation switch exists only when multiple views materially help the task.

---

### A3 — Record Detail

Purpose:

> Understand and act on one canonical record.

Typical content:

- record identity;
- factual state;
- primary actions;
- owned sections;
- related-record projections;
- timeline/activity;
- contextual support modes.

Avoid turning a detail page into an unstructured stack of cards.

---

### A4 — Focused Form / Editor

Purpose:

> Complete one bounded creation or editing task.

Use:

- semantic Form page width;
- clear field grouping;
- labels/instructions;
- validation at the field/task level;
- clear save/cancel/close behavior;
- dirty/pending state handling where needed.

Avoid:

- cards around every field group;
- repeated page title inside the form;
- business validation only in the browser.

---

### A5 — Settings Context

Purpose:

> Move between the cross-workspace administrative concerns of a person and an organization.

Settings has no landing page and no directory page. Entering it swaps the shell's sidebar content, inside the same `Sidebar`, for Back to app, a settings search, and four groups:

```text
You             Profile, Security & sign-in, Display
Business        General, Customer payments, Domains, Email sending, Features
People          Members (Invitations is its second view), Roles & permissions, Access history
System          Connections, MCP servers, Secrets & keys, Plan & usage
```

Opening Settings lands on the first destination the member may use. Every destination is a deep link and receives the Settings sidebar whether or not the person came through the menu. Back to app restores the appropriate workspace context and returns to the last page of the same business that was not Settings, validated as a path inside that business, otherwise Home.

Search covers these destinations and the configuration workspaces own (from `CONFIG_TARGETS`) and routes each to its canonical owner. Settings does not list workspace configuration.

---

### A6 — Settings Page Identity

Settings follows the shared page location contract (ADR-047): the bar shows `Settings › {Page}` (Access views `Settings › Access › {Page}`), "Settings" and "Access" are plain text because they have no index page, and the page title is not printed again in the content; the page keeps a visually hidden `h1`. Organization and personal destinations take this from the resolver (`SettingsPageHeader`). A role, a connection and an app being connected write the same trail themselves, because the resolver has no business noun for them. Custom fields and Secrets keep "Settings" with a visible title until the configuration review (B-D5). Forms use the bounded `form` width; pages with tables or catalogues use `fluid`.

---

### A7 — Settings Detail

Purpose:

> Configure one owned concern.

Typical composition:

- Settings breadcrumb;
- page identity;
- local sibling navigation when appropriate;
- form groups, each on the shared `CardSection` (or `Card` when the group has no heading of its own), so the Appearance preset reaches every Settings page alike;
- state/help near the relevant control.

A Settings page with an editor and a live preview side by side (Branding) uses the fluid page width; single-column forms keep the form width.

Do not repeat peer scope destinations inside another scope.

---

### A8 — Operational Configuration

Purpose:

> Configure a workspace/capability close to where it is operated.

Use when moving the operator away from the work would be harmful and the configuration clearly belongs to that operational domain.

If Settings already owns the configuration, link there instead.

---

### A9 — Dashboard / Insights

Purpose:

> Analyze canonical facts.

A dashboard may combine several metrics and visualizations.

Every metric should answer a real operating question.

Do not create charts because the page is called a dashboard.

Analysis must link back to the operational records or destinations where action occurs.

---

### A10 — Master–Detail

Purpose:

> Operate a list/stream while preserving selected-record context.

Examples:

- Inbox;
- queues;
- communication threads;
- dense administration workflows.

Desktop may use adjacent panes.

Phone must collapse into a sequential flow rather than compressing both panes into unusable columns.

Selection state should be URL-backed when direct navigation/history matters.

---

### A11 — Operational Console

Purpose:

> Support active, high-density operational work.

Examples:

- calling;
- dispatch;
- live communication;
- scheduling operations.

Console surfaces may prioritize dense controls and current state over explanatory content.

Placement in a console follows one rule: a control that changes the whole tool (its presentation, popping it out, a setting such as whether this browser rings) is in the tool's header row; a control that changes one pane (collapsing it, its filters, its tabs) is in that pane; and the action that moves the work forward sits beside the thing it acts on. A side pane with several kinds of content uses `Tabs` so looking something up never moves the working surface beside it; the Dialer's Contact details / Call history pane is the reference.

They still follow shared:

- page identity;
- control semantics;
- state;
- accessibility;
- responsive rules.

---

### A12 — Wizard / Onboarding

Purpose:

> Move through a bounded multi-step transition.

Required behavior:

- visible progress;
- clear step identity;
- preservation of already-known data;
- recoverable back/forward behavior;
- validation before irreversible transitions;
- clear completion/readiness state.

Do not ask for data already known from an authoritative prior step unless the user is confirming or correcting it.

---

### A13 — Platform Administration

Purpose:

> Operate the GildOps SaaS control plane.

Platform pages may use:

- collections;
- record details;
- dashboards;
- configuration;

but always within recognizable Platform scope.

Control-plane vocabulary should remain distinct from tenant-facing vocabulary where the concepts differ.

---

### A14 — Public / Customer Experience

Purpose:

> Complete a customer-facing task outside the authenticated operator shell.

Examples:

- booking;
- hosted form;
- proposal;
- portal;
- public website;
- payment return.

Use tenant/customer brand/context where appropriate.

Do not expose operator navigation or GildOps control-plane concepts.

---

### A15 — Auth / Personal Identity

Purpose:

> Authenticate or manage the Person.

Includes:

- login;
- sign-up;
- password recovery;
- Account;
- Security & sign-in.

Security-sensitive actions require clear state and confirmation.

---

### A16 — State / Exception

Purpose:

> Explain why normal content cannot be shown and what can happen next.

Examples:

- empty state;
- not found;
- unavailable;
- permission denied;
- feature locked;
- disconnected;
- error.

Truth comes first.

Do not fabricate a primary action when none is valid.

---

## Collections

Collections should share a predictable operating grammar.

### Toolbar order

Use only relevant controls, commonly:

```text
Search
Filters
Sort / grouping
View switch
Secondary actions
Primary action
```

The primary action should be visually and spatially stable across similar collections.

Do not scatter collection actions above and below the data.

**An option lives on the thing it acts on** (owner decision, 2026-12-29). The names: the *app bar* is the global strip (`WorkspaceHeader`: navigation toggle, location, Agent); the *page header* is `PageHeader`; the *toolbar* is the top of a panel.

- **A collection page** is one panel (`CollectionPanel` with `CollectionToolbar panel`) and draws nothing in its page header. The scopes are underlined tabs along the panel's top edge, in the business's accent. One bar holds search, Filters, View (sort, grouping and columns), one main action and the panel's menu; a phone gives search its own line. The rows, the bar for ticked rows and the page controls are inside the same panel.
- **The panel's menu** (`PanelMenu`, ⋯) is always the bar's last control and has one order: the panel's own actions, links to its other views, Activity and Insights, then a Settings group of the registered doors the member may open. A page with nothing to offer has no menu.
- **A page header stays** on a dashboard, for what belongs to no single panel, and on a record, for its name, state and actions.
- **Adoption** is page by page. Contacts is the first; every other collection still uses its page header until it moves.

---

### Search

Search should:

- state what it searches when ambiguous;
- preserve URL state when shareable/navigation-relevant;
- debounce remote search when needed;
- provide a clear reset;
- not masquerade as an advanced filter system.

---

### Filters

Filters should reflect meaningful domain dimensions.

Active filters must be visible and removable.

Do not hide an active filtering condition so thoroughly that a user believes data is missing.

---

### Tables

Use tables for structured comparison across repeated records.

Tables should support:

- readable column hierarchy;
- stable row actions;
- sorting only where meaningful;
- explicit empty/loading/error states;
- horizontal scrolling where preserving columns is better than destructive compression.

Do not force a desktop table into unreadable stacked cells solely to avoid horizontal scrolling.

A table always sits on a surface. `DataTable` draws its own `TableFrame` (`data-slot="table-frame"`), which follows the Appearance preset like a panel; a hand-written table wraps itself in `TableFrame`. Inside a card, panel, dialog, sheet or drawer the frame gives way to that surface's edge, so a table never draws a box inside a box.

---

### Cards

A Card is a container primitive, not an archetype.

Use cards when they communicate a meaningful independent object or grouping.

Settings form groups are meaningful groupings and use `CardSection` (see A7); the rule below is about adding a card for its own sake.

A headed group that sits directly on an operator page is also a meaningful grouping: a record's facts, a related list, one section of a detail, configuration or Administration page. It goes on the shared `Card` (`as="section"`, with `SectionHeading` inside), so the Appearance preset reaches it as it reaches every other surface. A plain `<section>`, a `Section` separator or a `GroupHeading` label directly on the page leaves the group flat while its neighbours lift. `Section` and `GroupHeading` divide groups only inside one surface: a card, drawer, sheet or dialog.

Nothing else is laid bare on an operator page either. Content reaches the page only on a preset surface: a card, an operational panel, a table frame (an empty table and a plain list sit on one too), a metric tile, a dashboard chart panel or the calendar board. That covers a page whose only content is a notice ("Your role cannot…") or an empty state, a record's tab content, and an editor's panes. What may stay on the page background is the page's own frame: the header and its `meta` (a reporting period or record facts belong there, not in a line below it), breadcrumbs, record and section navigation and tabs, a collection's toolbar (search, filters, view switcher), its count caption and pagination, and a form's action buttons under its cards.

Do not use a card simply because:

- a section needs spacing;
- a form needs a background;
- a title needs a border;
- the page looks “empty.”

Avoid the default syndrome:

```text
Title
Description
Card
Card
Card
```

unless the task genuinely consists of independent card-like objects.

---

### Boards

Boards are appropriate when state/stage movement is central to the task.

A board must account for:

- large column counts;
- large record counts;
- horizontal navigation;
- drag/accessibility alternative;
- mobile fallback;
- filtering;
- state-change authorization.

---

### Maps

Maps are appropriate when geography materially changes the decision.

A map should not replace a collection's textual access to the same records where accessibility and scanability require both.

---

## Forms

Forms are task structures.

Use semantic grouping.

---

### Labels and help

Every field has an accessible label.

Help text explains, when needed:

- format;
- consequence;
- an actionable blocker;
- the meaning of an unfamiliar business term.

Help text never describes the feature.

Do not use placeholder text as the only label.

---

### Validation

Validation occurs at several levels:

```text
input formatting
domain validation
authorization
database constraints
provider validation
```

The UI should display authoritative errors near the relevant task/field when possible.

Do not duplicate every business rule in client JavaScript and assume the result is authoritative.

---

### Save behavior

Use explicit save when changes are material, multi-field or consequential.

Use immediate mutation only where:

- the action is narrow;
- the effect is clear;
- rollback/error behavior is understandable.

Pending state must prevent accidental duplicate submission when duplication would matter.

---

### Destructive actions

Destructive actions require consequence-appropriate friction.

Confirmation should state:

- what changes;
- whether it can be undone;
- what related state is preserved or affected.

Do not require ceremonial confirmation for harmless reversible actions.

---

## Ethical interaction

Similar controls look and behave alike. Navigation, setting changes, disclosure and destructive actions are visibly different.

- Do not use dark patterns: deceptive defaults, trick questions, disguised advertising, surprise charges, false urgency, misleading hierarchy or manipulated consent.
- Prevent errors rather than explain them afterwards. Offer undo or confirmation in proportion to the risk of the change.
- Turning a feature off must not imply its data was deleted. Confirmation and recovery text state exactly what is kept.
- Do not invent a switch for a capability that is structurally required, and do not show a disabled control whose purpose the person cannot discover.
- Keep entitled, on or off, ready, setup required, unavailable, and permitted distinct. The backend owns these facts. The UI may simplify how they are shown but does not merge or recompute them.
- Feedback is truthful and separates pending, success and failure. Results are announced accessibly.
- A person should not have to learn internal domain or provider terms to finish an ordinary task.

---

## Status and feedback

Every asynchronous action should have an understandable state:

```text
idle
pending
success / applied
error / refused
```

Use loading indicators that preserve page structure where possible.

Avoid full-page spinners for local mutations.

Which channel carries a message (toast, inline, persistent alert) follows the disclosure patterns in Content priority and progressive disclosure.

### Status colour

Colour on a status states a fact, never a label's wording.

- GildOps-owned facts may carry a semantic tone: a verified connection, a failed execution, a setup area that is ready. They use `success`, `warning` or `danger`.
- Tenant-authored statuses stay neutral. A stage, case status or custom label the organization wrote has no platform meaning, so it is never coloured by comparing its text. Where a domain keeps an authoritative classification (an opportunity stage's Open, Won or Lost; a case's open or resolved state), that classification may supply a tone, separately from the label.
- Brand and interaction colour (`accent`, `accent-text`) never carries operational meaning.
- State is never conveyed by colour alone: pair it with text or an icon.

---

### Success

Success feedback should confirm the result, not celebrate routine operations.

Prefer:

> Customer created.

over noisy generic celebration.

---

### Errors

Error messages should:

- describe what failed in user language;
- preserve input where safe;
- distinguish validation from system failure;
- provide recovery when one exists;
- avoid leaking sensitive provider/security details.

---

### Empty states

An empty state answers:

```text
What is absent?
Why might it be absent?
What can I do next?
```

Do not use the same “Nothing here yet” message everywhere.

---

### Locked / unavailable

Different causes need different states.

Examples:

```text
not entitled
not permitted
not configured
provider unavailable
no data yet
feature not implemented
```

Do not collapse these into “Disabled.”

A group of unentitled capabilities may be gathered into one labelled area with a single route to the plan view, while each row keeps its own accurate state.

---

## Settings UI

Moved to [docs/surfaces/settings.md](surfaces/settings.md#settings-ui).

---

## Platform UI

Administration is a context of GildOps' organization shell (ADR-057): the same shell, header, Agent, appearance and responsive navigation as every workspace, never a separate visual application.

Reuse:

- shell;
- page identity;
- collections;
- record details;
- forms;
- support rails;
- state patterns.

Platform may use denser information presentation because its users perform administrative/system work.

Density is not permission to abandon hierarchy.

Administration Dashboard uses `WorkspaceHome`, `WidgetGrid`, `Widget`, shared sections and tables for authorized operational facts, findings and recent provider operations. It does not repeat the sidebar directory. Unavailable sources are not zero metrics. Twilio's Dashboard separates selected-parent connection/credential facts from organization and resource readiness. Resources projects the existing inventory and links to canonical organization number management.

Small account creation uses `GuardedDialog` and the existing account form, with unsaved-change protection, focus return and refresh after saving. `ConfigureRegistrar` and the full settings route share the same security, account and lifecycle composition for generic and Twilio accounts. Record inspection and duplicate resolution retain their focused routes and confirmation controls. Contextual review opens the existing Agent rail with record pointers; it introduces no new chat or panel owner.

Administration inherits GildOps' organization `VisualScope`, so personal Appearance and the business's brand apply there as in every workspace.

The application interface and Studio use these distinct presentation owners:

| Concern | Owner and effect |
| --- | --- |
| Semantic design tokens | Shared visual foundation for surfaces, typography, controls, focus, state and spacing |
| Personal Display | Saved account preference (theme, density, motion) applied by the account shell; affects the operator interface, including Administration |
| Density, shape, motion and appearance presets | Closed token choices resolved by `VisualScope`; never authorization, entitlements or business configuration |
| Page/workbench layout | Shared page, navigation and panel contracts; a layout preference changes arrangement, not routes or capabilities |
| Dashboard arrangement | The existing scoped dashboard preference or browser preference for that dashboard; never another theme or navigation registry |
| Studio | Creates and previews customer-facing websites, forms and portals through their own experience/design contracts; operator Appearance is not exported into a published customer surface |
| Administration Navigation design | Explicitly permission-gated staff tools for previewing application navigation; a browser preview does not change the application's authority model |

Administration has no separate theme, density settings or Studio. Its dialogs and drawers portal
inside the same visual scope as the page. Business branding, a person's operator preferences and
published customer-experience design remain separate, even when the same person edits all three.

---

## Responsive behavior

Responsive design is intentional re-composition, not desktop shrinkage.

For every significant surface, decide:

- what remains visible;
- what moves;
- what stacks;
- what becomes a sheet/drawer;
- what becomes sequential;
- what scrolls;
- which controls remain persistent.

---

### Breakpoint behavior

Test at meaningful layout classes rather than arbitrary device brands.

At minimum, verify:

- phone;
- tablet/compact;
- desktop;
- wide desktop where rails/panels dock.

A surface with a meaningful custom transition may require an additional viewport.

Responsive parity means equivalent task access, not identical layout.

- Desktop places controls beside their labels and uses available width. Do not reduce a desktop workspace to a phone-width column.
- Phone stacks deliberately and puts controls first. It does not shrink desktop components.
- Preserve functional density. A settings list must not grow to several screens through repeated descriptions and repeated calls to action.
- Check touch target size and where menus, popovers and sheets open.

---

## Accessibility

Accessibility is a functional requirement.

At minimum:

- all interactive controls are keyboard reachable;
- focus is visible;
- labels/names are programmatic;
- disclosure controls expose state;
- dialogs/sheets manage focus correctly;
- semantic elements match their purpose;
- status is not communicated by color alone;
- contrast meets the WCAG 2.2 AA baseline in Colour roles and contrast;
- tooltips, popovers, menus and sheets work by keyboard and touch, can be dismissed, and have accessible names;
- motion respects reduced-motion preference;
- table/board alternatives remain operable;
- touch targets remain usable on phone;
- error messages are discoverable and associated with fields where relevant.

Do not create a visually custom control when the existing accessible primitive already provides the required behavior.

---

## Motion

Motion communicates:

- spatial relationship;
- state change;
- continuity;
- feedback.

Motion should be subtle and functional.

Avoid motion that:

- delays the task;
- obscures content;
- creates layout instability;
- ignores reduced-motion preferences;
- exists only to make ordinary navigation feel “premium.”

---

## Content and terminology

Use domain language from `docs/domain-model.md`.

Do not expose implementation jargon where the user has a better business concept.

Examples:

```text
Provider Account
```

belongs in Platform Administration.

A tenant may instead see the resulting:

```text
Phone number
Sending domain
Connection status
```

when those are the concepts they operate.

Use consistent verbs.

If an action is called “Invite member” in one Access screen, do not call the same action “Create user” elsewhere.

### Words we use

Applies to every screen, message, email and public page. `scripts/check-ui-copy.mjs` enforces the banned words in `pnpm check`.

| Instead of | Say |
| --- | --- |
| configuration, configured | "settings", "set up", or nothing. An area is "X settings", not "X configuration". |
| deployment, installation (a gap on GildOps' side) | "isn't available yet", worded as GildOps' gap, never the owner's. Where the owner can't act, say so or hide the control. |
| status, state (of work) | "stage", or the business's own noun through `businessLabel`. |
| provider | The real service (Stripe, Twilio, Google) where known; otherwise "your email service", "the payment service" and so on. |
| capability | "skill" for resources; "permission" for roles. |
| module, entitlement | "feature"; "your plan". |
| preset | "starting point" for roles; "style" for appearance and branding. |
| tenant | "business". |

- Never on screen: canonical, runtime, schema, diagnostics, prerequisite, advisory, metadata, artifacts, payload, slice.
- Never show a raw code. Map status and event codes to plain labels.
- Prefer deleting an explanatory sentence over rewriting it.
- A database refusal reaches a person only through `fromDatabaseError` (`lib/domain/errors.ts`), never as the database's own text.

---

## Loading, error and permission boundaries

Every routed surface should account for:

- loading;
- no data;
- error;
- permission denied;
- not entitled;
- not found;
- unavailable dependency;

where those states are possible.

Do not treat a redirect to a generic marketing 404 as acceptable authenticated-shell behavior.

Errors should remain in the correct context/shell when possible.

---

## Verification

A UI change is not verified solely because:

- TypeScript passes;
- unit tests pass;
- a source scan sees a component;
- the page compiles.

For user-visible changes, verification includes rendered evidence.

---

### Browser verification

Inspect:

- routing;
- interaction;
- keyboard/focus;
- drawers/sheets/dialogs;
- browser APIs;
- data state;
- errors;
- responsive transitions.

---

### Visual verification

Inspect:

- hierarchy;
- alignment;
- spacing;
- density;
- wrapping;
- clipping;
- overflow;
- table/board behavior;
- panel geometry;
- empty/loading/error states;
- major viewport classes.

Also check, where the change touches them:

- every visible descriptive sentence has a reason under the content test;
- contrast and semantic colour in light, dark and a representative alternative tenant accent;
- every relevant combination of entitlement, activation, readiness and permission, without changing backend authority;
- disclosure controls by keyboard, touch, dismissal and accessible name;
- no critical information exists only in a toast, a hover-only tooltip or a colour.

For a substantial visual change, keep before and after evidence and record any intentional deviation from this document.

---

### Visual regression vs exhaustive audit

These are different tools.

#### Visual regression

Use a small representative baseline of canonical patterns.

Purpose:

> Detect unintended visual change in established reference surfaces.

Do not snapshot every current inconsistency and call it canonical.

#### Exhaustive UI audit

Use broad route/surface capture.

Purpose:

> Find inconsistency, breakage and drift across the application.

The audit should record:

- route template;
- actual URL;
- viewport;
- screenshot;
- runtime console errors;
- failed requests;
- source/archetype mapping;
- unreached routes.

An unreached dynamic route is reported honestly rather than forced with invented IDs.

---

## Creating or changing a surface

Before implementation:

1. identify the user's primary task;
2. identify the owning domain/workspace/scope;
3. select the primary archetype;
4. decide what must be visible now, what is on request, and what is omitted (content priority);
5. inspect existing shared components/patterns;
6. identify states and permissions;
7. identify responsive transitions;
8. identify support modes, if any.

During implementation:

1. use shared page geometry;
2. use shared page identity;
3. use shared navigation grammar;
4. use shared semantic spacing;
5. keep business rules out of presentation;
6. expose real states;
7. avoid duplicate canonical records.

Before completion:

1. run the relevant tests;
2. open the rendered surface;
3. verify desktop;
4. verify tablet/compact when behavior changes;
5. verify phone;
6. verify empty/error/locked states as applicable;
7. verify keyboard/focus for new interactions.

---

## UI anti-patterns

Do not introduce:

- title + generic explanatory sentence by default;
- eyebrow labels above headings;
- border/card around every section;
- route-local arbitrary page width;
- route-local spacing used to repair shared geometry;
- multiple unrelated implementations of sibling local navigation;
- duplicate page title in breadcrumb and heading without purpose;
- configuration duplicated in operating surfaces and Settings;
- `Overview` beside `Home`;
- placeholder workspace rows;
- navigation destinations that are actually actions;
- action controls that visually behave like links without reason;
- hidden filters;
- mobile desktop-table compression that destroys readability;
- modal behavior for persistent support tools;
- hard-coded platform/tenant scope differences inside generic primitives;
- UI-only permission checks;
- generic “Disabled” state for entitlement, permission and configuration failures;
- a description, status line or metadata field shown only because the data has it;
- a repeated purchase or upgrade action on every locked row;
- an info icon on every row;
- critical guidance held only in a tooltip, a toast or a colour;
- an unavailable capability presented as a paid upgrade;
- dark patterns (see Ethical interaction);
- fake dashboards composed of arbitrary cards;
- visual changes reported as verified without opening the application.

---

## Guided configuration continuity

Moved to [docs/surfaces/work.md](surfaces/work.md#guided-configuration-continuity).

## Finance pricing planning

Moved to [docs/surfaces/finance.md](surfaces/finance.md#finance-pricing-planning).

## Document boundaries

This document owns:

- UI hierarchy;
- content priority and progressive disclosure;
- navigation behavior;
- page identity;
- page geometry;
- semantic spacing;
- surface archetypes;
- collection/form/state grammar;
- responsive behavior;
- accessibility expectations;
- visual verification.

It does not own:

- domain definitions;
- database schema;
- authorization enforcement;
- deployment;
- product implementation status;
- provider contracts;
- workspace and feature surface specifications (`docs/surfaces/`).

Those belong to their respective canonical documents.

## Marketing workspace

Moved to [docs/surfaces/marketing.md](surfaces/marketing.md#marketing-workspace).

## Persistent application controls

Moved to [docs/surfaces/shell.md](surfaces/shell.md#persistent-application-controls).

## Workspace Configuration navigation

**Navigation must represent meaningful destinations or alternate views, not ordinary content structure.**
A page containing multiple sections does not automatically justify section navigation, tabs or a
secondary sidebar. Before introducing navigation, establish:

1. Whether the destinations have independent routes.
2. Whether the content represents different tasks or one continuous workflow.
3. Whether an existing navigation owner already provides the destination.
4. Whether additional navigation improves usability enough to justify its complexity.

Default to the simplest composition that preserves functionality. A page is an independently routed
task; a section groups content within it; a tab switches necessary alternate views; an anchor marks
a position in the same document; a drawer supports a focused temporary interaction. Headings alone
do not earn navigation. Avoid duplicate titles, context, destinations and generic decorative icons.

Configuration roots and General Settings: [docs/surfaces/settings.md](surfaces/settings.md#configuration-roots-and-general-settings). Platform navigation and the business telephone: [docs/surfaces/shell.md](surfaces/shell.md#platform-navigation-and-the-business-telephone). Channel diagnostics: [docs/surfaces/communications.md](surfaces/communications.md#channel-diagnostics).

### CRM Contacts and opportunity Pipeline

Moved to [docs/surfaces/crm.md](surfaces/crm.md#crm-contacts-and-opportunity-pipeline).
