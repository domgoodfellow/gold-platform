# Studio surfaces

Workspace and feature surface specifications. System-wide rules, including **Core rules**, are in [docs/ui-system.md](../ui-system.md). Before changing a surface here, check `docs/decisions/` for ADRs that name it.

## Studio as the creation context

Studio's responsibility is authoring and evaluating reusable systems — experiences (website, forms, customer portal, templates), agents and workflows — around a common lifecycle: create, experiment, evaluate, version, publish, observe. In the unified layout (ADR-056) Studio's sidebar holds Overview (Studio Home), Experiences, Interface design for GildOps staff, and links to shared Settings; AI and Automations are workspaces of their own in both layouts, reached from the sidebar and from Studio's heading switcher (ADR-063 point 8). Studio is the authoring experience, not a new backend: agent drafts, published versions, tools, knowledge and deployments stay with AI; rules and runs stay with Automations (ADR-019, ADR-055); website and portal revisions keep their own publication contracts. Each tool keeps its route and breadcrumb, and only tools the member may open are listed.

Not built yet, and not shown: a unified Projects index across website, forms, portal, agents and workflows; shared versions, components and releases. A Projects index would read each owner's existing records and permissions; it must not become another store of them.

## Interface design

GildOps' own development tools, never a business's branding: Studio → Interface design → Navigation compares and previews the application's sidebar layouts (`docs/surfaces/shell.md` → *Unified navigation preview*). Reached only by GildOps staff with the interface-design platform permission in GildOps' own business; `organization.manage` grants nothing here.

## Website previews and editors

Every private picture of a website draws it through `ExperienceView`, the renderer the live site uses for that site's experience (`docs/public-web.md`, ADR-058), inside `components/display/preview-frame.tsx`: an isolated viewport at a reference width, scaled to its space and centred, whose document never scrolls. Public breakpoints and container queries follow the reference width, not the application's.

- **Visual previews** (website, page and section templates) open `components/display/preview-surface.tsx`: a full-screen dialog with the title, page list, Desktop/Tablet/Mobile widths, any action on the previewed thing and Close outside the rendered content, and the preview body scrolling vertically. Escape closes it and returns focus to the trigger; the collection keeps its filters and search; previewing creates nothing. The page drawer stays for forms beside the page and is not enlarged for previews.
- **The website editor's canvas** draws the working page at the chosen width, with selection outlines wrapped around each section; links inside do not navigate.
- Consumers still to move to the preview surface: the Customer portal editor's Preview drawer and historical revision drawer, the portal template preview under Templates, and form previews. The Interface design navigation preview stays an interactive frame by design.

Studio's website, form and portal editors share one workbench, `features/studio/editor-layout.tsx`: Structure | Canvas | Inspector. On a wide workbench the side panels are columns, resizable between their minimum and maximum by pointer or keyboard (arrows by 16px, Shift for 64px, Home/End, Enter collapses), each collapsible and restorable on its own, and Maximize gives the canvas the full width and restores the panels as they were; the workbench is one screen tall and each pane scrolls itself. Below 896px of workbench width the canvas fills the width, the page scrolls, and the same controls open the panels as page drawers. Widths and collapsed panels are remembered per editor in the browser. Editing state belongs to the editor, so resizing, collapsing, maximizing or changing layout never discards it.

The website toolbar names the working revision and its state, whether edits are unsaved or when the draft was saved, and which revision is published (and whether a GildOps release published it). A stale draft (`docs/public-web.md`) carries a persistent alert with the published revision one click away; Publish on a stale revision asks to replace the newer one by number. Discard draft asks first and says the draft stays in history. History lists every revision with the live and working ones marked, opens each as a private preview, and restores any other revision once no draft is open; `?panel=history` opens it from a link. The revision preview's banner names the revision, where it stands against the published one and, for GildOps' site, the build that drew it.

## Studio Home

Studio Home is a `WorkspaceHome` dashboard: the workspace bar names it, and its header holds New form and Configure. Each fact is shown once and each entry point appears once; every destination comes from `features/studio/studio-destinations.ts`, so a summary and an attention item about the same concern open the same place, and a link is offered only to a member who may open it.

- **Summaries.** Website (its state and the shown revision), Forms (active, with published and with drafts), Responses, and Booking.
- **Booking** is the first missing step, each a different fix: Off while the booking module is not usable (opens Settings → Features); No bookable types (opens Work types → Booking); No public address (opens Domains → Public booking address); otherwise the number of bookable types with the public page (opens Work types → Booking). It never opens an arbitrary work type or its Workflow tab. Readiness consumes usable module access, published bookable types and a public slug.
- **Website.** The published revision (or the working draft when nothing is published) as a thumbnail: its home page through the site's experience at a 1440px desktop width, one 900px screen tall, at most 26rem wide, inert and without preview banner or editor controls, beside when it was published, the working draft and Publishing & history (the website with history open). Open preview, View site and Open editor are the panel's actions. With no website the panel's empty state offers Create website. View site requires both a ready managed hostname and a published revision. A published site can simultaneously have an unpublished working revision.
- **Forms & content** and **Recent submissions**, side by side where there is room, then **Templates** (Website starters, Pages & sections, Form templates).
- **Supporting column.** Needs attention (unpublished or stale website drafts, a revision in review, unpublished forms, no bookable type, no public booking address; a stale draft opens history), Suggestions (logo, public profile introduction), Public surfaces (Branding, Public address, Customer portal invitations) and Recent activity. Portal invitations remain in CRM; brand and public-address configuration remain in Organization Settings.

Panels keep the shared dashboard geometry, so an empty panel holds its height and states its emptiness once.
