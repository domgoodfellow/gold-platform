# GildOps Public Web

## Purpose

Service notification preferences are a contextual disclosure in the authenticated customer Portal.
Mailbox confirmation establishes notification consent, never Portal authorization. Confirmation
codes are entered in the same host-scoped Portal session that requested them. Notices contain no
invitation bearer token, session token or automatic cross-origin login link. The minimum re-entry
contract links to a currently resolved verified custom Portal hostname, otherwise the existing
managed hostname where available. The link has no credential: an existing session works only on
its own host. The email explains that a customer whose session has ended must use the existing
invitation, or ask the service organization to resend it. If no hostname resolves, only that
explanation is included. A public Portal hostname alone does not authenticate a customer. Forms, payments, review
decisions and their hostname/session enforcement retain their existing contracts.

This document defines the **canonical architecture for GildOps-owned and organization-owned public web experiences**.

It owns the rules for:

- GildOps' public marketing site;
- organization websites published through Studio;
- public forms;
- public booking;
- proposal review;
- customer portal entry;
- public hostnames and custom domains;
- published revisions;
- public media;
- search/metadata behavior;
- attribution and public intake;
- legal-document publishing boundaries.

It does not own private operator UI, tenant authorization generally, provider internals, or deployment procedure.

Related documents:

- `docs/product.md`
- `docs/domain-model.md`
- `docs/architecture.md`
- `docs/security.md`
- `docs/integrations.md`
- `docs/deployment.md`

---

## Public surface classes

GildOps has several different public-facing surfaces.

They must not be collapsed into one generic "public app."

### GildOps marketing

Purpose:

> Explain GildOps, qualify demand, and create attributable inquiry/discovery context.

The marketing site speaks in GildOps' voice.

It may create narrow CRM/intake records in GildOps' own Organization through controlled public writes.

It does not expose tenant operating state.

### Organization website

Purpose:

> Publish an Organization's approved public identity and authored content.

Studio owns authoring and publishing.

The website consumes approved organization/domain records but does not become a second source of truth for the business.

### Booking

Purpose:

> Offer customer self-service against the authoritative Scheduling, Work and policy model.

Booking does not own availability.

Displayed availability is advisory until the authoritative scheduling write accepts the commitment.

The booking page is published at `/book/{address}` while the business takes bookings (it holds Booking, its account is in standing and at least one kind of work is bookable; ADR-078). It reaches the same page two more ways, neither needing code from the business:

- **A booking domain.** A verified custom hostname connected to the Booking page surface opens it at `/` (`hostname_booking_slug`, which answers only while the business takes bookings). Other paths on that hostname resolve as on any public hostname.
- **The booking embed.** Settings → Domains hands out `<div data-gildops-booking="{address}"></div>` with `embed.js`, which frames `/embed/book/{address}` and sizes the frame to its content through `gildops:booking:height` messages. The framed page draws no business header; the host site does. A booking made in the frame is confirmed in place, naming the kind of work and its time, instead of opening the customer's booking page: that page depends on the visitor's session cookie, which a frame on another site cannot rely on.

### Public forms

Purpose:

> Collect structured input using a published Form revision.

Studio owns the Form.

The destination domain owns any Customer, Work Item, Support Case or other record produced from the submission.

### Proposal review

Purpose:

> Allow an intended external recipient to review and respond to one commercial proposal.

Proposal access is not Membership and is separate from Portal access.

### Customer portal

Purpose:

> Expose a narrow authenticated projection of an Organization's records to its customer.

The Portal does not own Customers, Work Items, Invoices or Payments.

Studio → Customer portal owns a typed, organization-scoped definition with pages, stable module instances, navigation and settings. Work, Invoices (including authorized Payments) and offered Forms share presenters between the live Portal, editor, templates and labelled-example preview. The Structure | Canvas | Inspector editor supports narrow-screen drawers. Managers save, send the exact saved version for review, publish immutable revisions, inspect history and restore into a draft. Publication requires that the business holds the Portal (ADR-079).

Existing invitations retain the default until first publication; private edits do not strand customers. Unpublishing pauses access without revoking links or deleting records. A Portal opens only while the business holds `portal_auth` and its account is in good standing; Work and Invoices also need `portal_history`, and starting a card payment `card_payments` (ADR-079). A module row alone opens nothing. Suspension closes the Portal without deleting invitations or records, and a payment already started still settles. Published navigation determines accessible pages at `/portal/pages/{path}`; unknown or excluded pages are not found. Form placement remains `portal_forms`, with the exact published Form revision. Direct Form submissions and payment initiation require published module exposure in addition to their domain guards.

Portal Form submissions carry the revision actually opened by the customer. A newer publication
refuses the stale response even when its answer shape still fits, and offers the existing Form
reload flow. The Portal does not define a separate Forms module activation: canonical placement,
current Form publication, Portal entitlement/exposure and customer authorization are the guards.

The deliberate default retains the predecessor's full authorized record lists, subject to the
existing source-query bounds. Configured module record limits apply after custom publication;
creating a draft does not silently truncate an existing customer's history.

Services is an opt-in typed module in the canonical Portal registry, with heading, List/Cards/Summary
presentation and a 1–100 record limit. The Managed Services Portal template creates independent Home,
Services, Billing and Forms pages; the legacy default and existing templates do not add Services.
`portal_service_disclosures` derives Organization and Customer solely from the live PortalContext,
requires current Portal activation/entitlement and published navigable Services exposure, and returns
only approved disclosure fields. No customer-supplied ownership IDs or raw engagement/artifact rows
are accepted. An optional disclosure ID remains customer-scoped and fails after withdrawal.

Saving seller disclosure drafts does not alter approved content or republish the Portal layout.

Services can additionally present explicit Customer Review requests pinned to an approved disclosure revision and optional approved deliverable presentation. The customer inspects the shared material, confirms an operational acknowledgement, or submits a written change description of at most 3000 characters. The UI states that this does not sign a contract or authorize deployment. Pending, Approved, Changes requested, Withdrawn, Superseded and unavailable-material states reflect persisted records; failed responses remain visible for correction. Saving a disclosure draft never changes the review target. Publishing a replacement supersedes pending reviews; withdrawing material blocks response. Final decisions remain historical.

Review actions use the existing Portal session, hostname binding and current published Services exposure. Customer/Organization ownership is never accepted from form input. Changes requested creates a same-customer Support Case through bounded external intake, without allowing priority, assignment, queue, SLA or resolution fields. Request text is retained in the immutable review response, not copied into multiple ticket/history records. Internal CRM shows attribution, original review reference, current state and an authorized Support link; Support shows the original source alongside its own resolution lifecycle.
Removing Services in a Portal draft retains live access until layout publication; publishing removal
blocks direct service RPCs. Withdrawal takes effect on the next uncached request. Portal responses
retain private/no-store headers. Approved descriptions and progress remain seller snapshots, rather
than live tenant configuration reads. Relationship ending suppresses deliverables while retaining
the deliberately published seller summary. Empty Services means no updates are currently shared,
without making a claim about the customer's commercial relationship.

---

## Public shell boundary

Public/customer surfaces do not inherit the authenticated operator shell.

They must not expose:

- operator navigation;
- Platform Administration;
- tenant configuration;
- provider credentials;
- internal commercial economics;
- unrelated Organization records.

Auth and access behavior must be designed for the public task rather than borrowing operator Membership.

---

## Organization website model

A website is published as **one site revision**.

The revision contains the pages, navigation and ordered section content that must be reviewed and published together.

Publishing moves one canonical pointer to one immutable published revision.

This prevents a visitor from seeing:

```text
navigation from revision N
+
page content from revision N+1
```

### Stable identity

A page or section is identified by a stable internal ID.

Its path or display label is mutable presentation.

Internal navigation should reference the page identity rather than depend on a mutable path string as identity.

### Homepage

The homepage is declared explicitly.

Do not infer homepage identity from an empty path or special route accident.

### Typed section vocabulary

Public sections use a closed, validated vocabulary with a corresponding:

- schema;
- editor;
- renderer;
- validation rule.

Do not allow arbitrary component names, executable scripts or unrestricted HTML to become the normal Studio content model.

A new section kind is complete only when authoring, validation and rendering all understand it.

### Draft and published state

Editing published content produces or updates draft state.

Drafts remain private.

Public rendering reads only published state.

AI may assist with draft content.

AI does not bypass the publish decision.

Studio calls revisions **versions**. Every save that changes something is a new one (ADR-075): the version before it becomes `saved`, read-only and still openable. A version nobody has saved into yet is written into instead. A site has at most one working revision, its newest version (`draft`, or `in_review` once sent). It records its **base**, the revision published when that work began, and the revision whose content it copied (ADR-058), and is **stale** once the published pointer has moved from its base, for example when a migration publishes a newer homepage; drafts started before bases were recorded are stale when anything was published after they were opened. With nothing newer than the published revision, that one is what the editor opens, and the first save makes a version of it.

Editing, saving, naming, previewing, sharing and sending for review need `website.edit` or `organization.manage`. Publishing needs `organization.manage` and takes the newest version, sent for review or not. A save after sending is a new version that is no longer in review.

Publishing a stale revision is refused unless the person confirms replacing the newer published revision by number; the publish event records that it did.

Opening the editor, history or a preview, and changing a preview's width, never create a revision.

### Restore

Opening an older version copies it forward as the newest one, based on the revision published at that moment, so it is not stale. Any version can be opened at any time, including one discarded before versions were kept; what was being worked on stays in history. Going back to the published version makes no copy.

Historical revisions are not rewritten.

### Private links

`public_site_shares` holds links to one version for somebody with no account (ADR-075). `/shared/{token}/{page}` draws that version through `ExperienceView` as the private preview does: not indexed, not cached, no referrer, forms that send nothing. Whoever holds the link can approve the version or ask for changes with a note; each answer is kept. Moving the link to another version clears the current answer and extends it to at least 30 days. A link that was turned off, has ended or never existed is the same not-found. The token is stored readable, like a portal invitation, and returned only to people who may edit the website.

### Client websites

A row of `public_sites` with a `customer_id` is a website a business is building for that contact: one for each contact, beside the business's own (ADR-075). It has the same versions, preview and links. Its header and footer use `identity` (name, tagline, introduction, email, phone, address, colour) instead of the business's public profile and Branding, and it is always the `organization_website` experience. A check keeps `current_published_revision_id` null, so no hostname, sitemap, campaign, assistant or knowledge source can read it. `hand_over_client_website` puts one version into the client's own organization as its newest, where it is published.

---

## Templates and starters

A starter/template is copied into Organization-owned authored state.

The Organization does not remain permanently coupled to a mutable Platform template.

This rule applies to:

- site starters;
- page templates;
- section patterns;
- Form templates.

Later edits to the Platform starter must not silently modify an existing Organization website.

---

## Forms

A Form is authored once and placed by reference.

Studio response review reads `list_form_submission_page` in pages of 50. This bounded manager-only RPC returns the authoritative total, customer/booking associations and the exact submitted revision definitions. It orders by submission timestamp and id so responses with identical timestamps do not overlap adjacent pages. The existing `list_form_submissions` latest-responses RPC remains available for bounded summaries. Selecting a response changes only local review state; pagination retains the owning form route.

Studio exposes copyable public links and embed snippets only while a form has a published revision and is not archived. Unpublished forms retain placement configuration and a publishing explanation. Archiving requires confirmation that public responses stop; historical responses and revisions remain available under the existing archive semantics.

Form History inspects a single saved definition through the manager-only `read_form_revision` RPC, scoped by Organization, Form and revision. It uses the canonical form renderer with disabled controls. Inspection does not restore content, edit history or replace the published revision. This also permits inspecting revisions with no submissions.

The consuming surface owns the placement.

The Form owns its fields/revision.

The destination domain owns the record created from a response.

Conceptually:

```text
Studio Form
↓
placement on booking / site / portal
↓
Form Submission
↓
authorized destination-domain operation
```

Do not copy the Form definition into every surface that uses it.

A submission must remain interpretable after later Form edits, so published/revision context must be preserved.

---

## Public hostnames and domains

A public hostname resolves to:

```text
hostname
↓
verified binding
↓
Organization
↓
public surface
↓
published revision/content
```

The hostname selects context.

It does not grant authorization.

### Managed subdomain

A GildOps-managed Organization hostname may be derived from Organization identity plus the configured platform public domain.

Do not persist a second copy if the hostname is already deterministically derived from canonical state.

### Custom domain

A custom domain claim is a durable Organization-owned public-domain relationship with provider-observed verification/configuration state.

Separate:

- claim;
- verification;
- provider configuration;
- certificate/readiness;
- primary/redirect policy;
- release/removal.

A tenant must not be able to write provider-observed verification state directly.

### Fail closed

Unknown, unverified, released or invalid hostnames must not resolve to arbitrary Organization content.

### Provider ownership

Hosting/DNS provider credentials remain Platform infrastructure.

An Organization owns the public domain relationship, not the GildOps provider account credential.

---

## Public authentication and external sessions

Public/customer access uses narrow external identity.

It does not create Organization Membership.

### Portal

A portal link may be exchanged into a dedicated external session.

Subsequent requests use the session rather than repeatedly carrying the bearer link.

Revocation must invalidate the access according to the portal lifecycle.

### Proposal review

Proposal access uses its own external session/identity context.

A signed-in operator account must not silently become the proposal recipient.

Responses apply to the exact proposal version the recipient reviewed.

### Host preservation

Authentication initiated on a tenant/customer hostname must preserve safe intended context where the product supports that flow.

Return destinations must be normalized application-controlled paths.

Do not accept caller-supplied absolute redirect URLs.

---

## Public writes

Anonymous/external public writes use narrow operations.

The browser should not choose authoritative:

- Organization ownership;
- provider resource ownership;
- commercial amounts;
- internal status;
- sender identity.

Derive these from trusted stored relationships wherever possible.

Public functions/RPCs should accept the minimum information required for the task.

---

## Booking privacy

Public booking may consume Scheduling feasibility without exposing another customer's private work.

A visitor may see:

```text
available time
unavailable time
policy explanation appropriate for the visitor
```

A visitor must not receive:

- another customer's address;
- assigned private Resource identity unless the product deliberately exposes it;
- internal schedule rows;
- private travel context.

Where feasibility requires private surrounding schedule data, calculate it on a trusted server/database boundary and return only the public answer.

---

## Public media

Public media is a Library/public-content concern.

It is not the same concept as operational Assets.

A public media record should preserve appropriate metadata such as:

- Organization ownership;
- storage object reference;
- MIME/kind;
- title;
- alt text;
- dimensions where relevant;
- source/provenance;
- rights/license note where relevant;
- visibility;
- archived state.

Storage owns bytes.

The database owns business metadata and access relationships.

A public renderer may use only media approved for public use.

An external drive can be an import source.

The live public site should not require the source drive to remain online.

---

## GildOps marketing information architecture

Marketing navigation should be driven by real content and proof.

Do not create thin pages merely to fill a sitemap.

Typical durable public destinations may include:

```text
/
platform
solutions
demo
about
contact
legal
authentication
```

Industry, resource, integration-directory or pricing pages should be published only when they have:

- distinct useful content;
- an owner;
- accurate product/commercial facts;
- enough evidence to justify the page.

Public marketing language such as "Sales" or "Customer Service" does not redefine the operator workspace taxonomy.

GildOps is presented as individual tools, AI and automation, and connected applications, so a visitor can buy one product without adopting the whole platform. The product inventory lives in `apps/web/lib/marketing/content.ts` and is grouped by how a business gets each product:

- **Tools you can use on their own:** Dialer, Websites and forms, Online booking.
- **AI and automation, set up with the business:** AI receptionist, Website chat assistant, Workflow automation, Business assistant.
- **Connected business applications:** Sales, Operations, Customer Service.

The header's Products menu and `/products` follow that grouping. `/products` describes every product (what it does, what a business needs to start, what it works with) under a stable anchor. A product gets a page of its own only when it has enough distinct content: today `/dialer`, `/sales`, `/operations` and `/customer-service`. The Dialer page's opening is authored in Studio as its own website page (below); the rest of these pages are code. An inventory entry describes only behavior the application has today; prices are not written in it: `/pricing` reads them from Finance.

The public site never says more about a product than GildOps' commercial catalogue. Each inventory entry names the catalogue features (`product.module.feature`) its description depends on and records one of three commercial states: available (every feature available and stable), in testing (one partly built, or its catalogue product beta or experimental) or not yet available (one planned, off sale or not catalogued). `marketing-availability.test.ts` derives the state from the catalogue and fails when the inventory disagrees; a change in availability starts in the catalogue. A claim that rests on a planned feature is not made. Implemented code without catalogue availability or live provider acceptance (the Dialer's carrier calling, the AI receptionist's voice service) is not yet available.

**Readiness stays internal** (owner decision, 2026-12-23, replacing the visible availability labels). Public marketing describes customer-facing capabilities and commercial outcomes. Internal implementation and testing status remain internal: no marketing page, menu, form or homepage composition shows a readiness label (Available, In testing, Not yet available, Beta, Coming soon and the like) or explains readiness in its copy. Commercial restrictions continue to govern purchase, provisioning and activation: the recorded state decides a product's actions in code (`purchasable` in `lib/marketing/content.ts`), so a product not yet available has no Get started or plan link anywhere and is only asked about. Public presentation is an editorial responsibility: what a page says about a product is written for the visitor, within what the catalogue supports, and a genuine limitation that affects a purchase is stated where it applies. The Integrations page lists the published connectors a business can connect (live or beta) and leaves planned ones out rather than labelling them. `marketing-readiness.test.ts` holds both halves.

Plans are not bought on the public site (owner decision, 2026-12-23, replacing the self-service purchase decision of 2026-11-23) until GildOps reviews its commercial pricing. `/pricing` lists GildOps' plans and add-ons through `public_plan_catalog`, so it names only what Finance offers: each plan's name, description, products and allowances, with no price, and Talk to us (`/demo`, with the product when the page was narrowed to one) as its only action. No public page states a GildOps selling price. A GET never selects a plan or records purchase intent: Pricing writes nothing, and the retired Start address (`/start`) redirects to `/pricing` whatever it carries. The `gold.chosen-plan` cookie it used to write is read nowhere and is deleted by the proxy from any browser that still sends it (`web/lib/route/retired-cookies.ts`); sessions and other cookies are untouched. Founding a business never puts it on a plan or starts a subscription. A business's plan is agreed with GildOps; the plan records, subscriptions, customer agreements, payment processing and entitlements GildOps already holds are unchanged, and `choose_platform_plan` stays in the database with no caller in the application.

The header's primary action is Get started (`/pricing`). An available product's page leads to the plans that include it (`/pricing?product={id}`) with Ask about beside it; a product not yet available is only asked about. Talking to GildOps is the funnel beside Pricing. `/demo` (Talk to us) shows GildOps' phone number when its public profile has one, and its form asks GildOps to call back; asking about a product names it: `/demo?product={id}` opens the form with that product chosen; an unknown value is ignored. The Dialer asks a few optional questions (calling users, shared or own numbers, inbound or outbound, rough volume, conferences/recording/AI answering). Only listed products and options are kept. The request goes through `submit_public_inquiry`, unchanged in ownership: one contact in GildOps' operating organization, with the product and its answers as the `productInterest` discovery answer (`provided`, from `demo_form`) beside team size and the visitor's free text.

GildOps' homepage stays a published site revision edited in Studio. Its products are authored as `capabilities` sections in the `list` layout whose cards link to those pages. A card link is typed content (`href` on the card), never inferred by the shared renderer from a card's title. On GildOps' homepage these sections are drawn through marketing compositions (below); the authored section vocabulary and the tenant renderer keep their existing layouts.

### GildOps' own look

The marketing frame (`MarketingShell`, marked `data-marketing-site`) carries GildOps' own palette, whose built-in values are declared in `globals.css`: cool porcelain, charcoal, metallic gold for the primary action and repairs, and restrained cobalt for technical details. Its dark scheme uses cool charcoal rather than warm neutrals. It is scoped to that frame, so a business's published website, Studio's canvas and every operator surface keep the platform's neutral roles. The published brand supplies the logo and lettering; the marketing palette is not controlled by Studio's accent setting but by the site's frame, below. The frame has one primary action, in the header, on every width; there is no fixed bar repeating it along the bottom of a phone.

**The site's frame** (owner decision, 2026-12-25). GildOps' header links and main button, whether the Products menu shows, the footer's columns, and the palette's page, text, panels, tinted sections, secondary text and small details (for light and for dark screens), gold, footer and closing band colours are authored in Studio and published with the revision, as `frame`. What is in the code is the default: `BUILT_IN_FRAME` (`lib/marketing/navigation.ts`) and the stylesheet's colours. A frame holds only what was changed, so a revision with none (`null`) draws exactly the built-in site, each value returns to the built-in one separately, and a built-in value changed in code still reaches every site that did not change it. Links lead only to the pages in `LINK_DESTINATIONS`. The Products menu's contents (the product inventory), Log in, the logo, and Privacy and Terms at the foot of every page stay in the code. A frame belongs to GildOps' own site; the database refuses one on any other. Studio warns where a changed colour makes text hard to read, and does not refuse it. A composition section keeps the materials and gold its own document sets; the frame's gold reaches the main buttons and the code-drawn seams, such as the closing band's.

**What the site is made of** (owner decision, 2026-12-25; GildOps' own site only). `frame.look` is a site-wide choice made in Studio under Look and material, and published with the revision. Absent is the built-in look: porcelain pieces and gold seams on a light or dark page. The content is the same in every look, and its geometry is worked out for each, so changing the look never leaves another look's gaps behind.

- `mended`: the page is one slab of stone, white on a light screen and black on a dark one, broken and joined with gold. The header and footer stay the site's own, in their own colours and lettering, over it. `MendedSurface` (`features/visual-composition/mended-surface.tsx`) measures each piece where the page lays it out, `mended-geometry.ts` breaks each composition into shards (`cutPieces`: neighbours keep one joint, open corners are struck off, edges lean into the bare surface) and works out the cracks that run on from the pieces around the words, and `mended-renderer.ts` draws it. An arriving piece leaves a dark hollow until the scroll brings it home, and gold runs in around it once it is there. A piece that is not part of a composition, such as the form beside a closing, is one element marked `data-slab`, broken across at each `data-slab-break` inside it. Ordinary sections are part of the stone too: a list, grid or panel is a `data-slab`, each `data-slab-cell` in it a piece that meets the next at a joint, and a closing is one piece. It has its own typeface (Mona Sans, served with the site under the SIL Open Font License), and buttons on the stone with two corners struck off. The same page at the same width always breaks the same way, and nothing generated is stored until somebody changes a crack. It follows the visitor's light or dark setting as it changes. Of the site's colours the stone takes only the gold; the header and footer take them all.
- `plain`: straight panels on a grid. `straight` (`composition.ts`) keeps only the pieces that hold something closes up the lines none of them stands on, and grows them into the room the empty ones leave, leaving open whatever no panel can reach; panels rise into place rather than tumbling, and an opening is shown whole.

WebGL is allowed for the mended look and nowhere else on a website (owner decision, 2026-12-25). It is the project's own code with no dependency. The words, links and layout stay the page's own HTML, and the drawing is decoration hidden from assistive technology. Until it draws, and without WebGL, without JavaScript or after the browser drops it, the stylesheet draws the same pieces in stone with SVG seams. It stops while the page is hidden, draws at most 1.5 pixels per CSS pixel, and with reduced motion draws only when something changes. No business's website loads it.

The frame has one header row at every width: the full navigation from 1024px, the menu drawer below that, and Log in beside the primary action from 640px. The background always fills the window. Header, main column and footer grow with the window, with one fluid gutter (`--marketing-gutter`), up to a 1920px composition width (`--marketing-composition-max`), and are centred beyond it, so nothing keeps scaling on 2200px, 2560px or wider screens. Fluid type and spacing are written against `--marketing-vw`, which stops at that width too. A composition may use the whole 1920px; a section of running content (one without a composition) holds to 1440px (`--marketing-content-max`), centred; prose blocks and focused forms keep their narrower reading limits (owner decision, 2026-12-23).

GildOps' marketing pages are composed, not decorated. A composition (`features/visual-composition`) is one geometry for a group of fragments: each width (compact, medium, wide, measured on the composition itself) places the same named fragments on an equal-track grid, and the outlines are derived from that placement so neighbours share exactly the same boundary. Seams are drawn only where two fragments meet. Real HTML content sits in the grid cells; surfaces, seams and light are decoration that assistive technology and the tab order never reach. Materials are token sets (`data-material`), so the same mechanism can carry an entirely different look; GildOps' set (porcelain, mist, quiet, cobalt, charcoal, graphite and gold seams) lives in `features/marketing-site/marketing-site.css`. Nothing is an image, a raster texture or random geometry.

**Motion compositions.** A composition can also come together as the reader scrolls, in one of three modes: **assembly**, where separated pieces move into place and gold fills each seam once both pieces beside it have arrived, **repair**, where the composition is whole except for one piece that moves into its socket and the seams around it fill with gold, and **connect**, where nothing moves and the gold runs out along the seams from one piece. One number per stage, `--vc-progress` from 0 (apart) to 1 (whole), drives every piece and seam through CSS, so scrolling back draws exactly the earlier state and the finished state is the same composition as the still one, with every piece at home and no transform. `CompositionMotion` writes the number from the scroll position, one value per frame, and never takes over scrolling; it and `LightingController` are mounted by `MarketingFrame` only on a standalone page (the live site, a revision preview), never in Studio's canvas or a thumbnail. Content stays real HTML in reading order; pieces, seams and sockets are decoration. With reduced motion, without JavaScript, or when a stage is held still, the composition is shown whole. The composition itself uses CSS and SVG only; the mended look below draws the same pieces with WebGL. Pieces told to come from the sides (`behavior.from`) come as sheets: those that touch at the wide arrangement keep one time, one distance and one turn, and a sheet nearly as wide as the page rises from below.

**Visual documents.** A motion composition is data, not code: a `VisualDocument` (`lib/domain/public-site/visual-document.ts`, format `gildops.visual-document`, version 1) holds everything needed to draw it again exactly: its name and canvas limits (widest 960–1920px, shortest row, narrow-screen behaviour), the fragments in layer order with stable ids, labels, materials and bound content, each width's grid areas, the drawn outlines, edges and seams (each seam names the two fragments it lies `between` and its gold `fill` window), the materials (light and dark colours, whether each takes the light), gold and light, and the motion (the named behaviour and the per-fragment tracks it produced). A piece may say where its content stands (`place`: left, middle, right or full width, and top, middle or bottom); absent is the middle. It may also say what is missing while it is away (`gap`: a title and a line under it), shown in its hollow and gone as the pieces set off; it is a caption to the picture, hidden from assistive technology. `behavior.from: 'side'` brings the pieces in as sheets from the nearer side of the page and `'below'` from under it; absent, each comes from around its own place. Content is bound through a closed set of registered components (`intro`, `link`, `text`, `demo`), with plain text and internal links only; there is no HTML, CSS, script, asset or external URL anywhere in it, every number and list is bounded, and a document is at most 131,072 characters of JSON. The engine (`features/visual-composition`: `document.ts`, `document-stage.tsx`, `motion.ts`, `authoring.ts`) only reads documents; reading reorders nothing by stored key order, so a document saved through PostgreSQL's `jsonb` draws exactly as it was authored. The homepage assembly and the Dialer repair are the two starting documents (`lib/domain/public-site/visual-documents/`). A starting document is only a seed: it is copied when Studio adds a composition section, and the development-only `/dev/compositions` lab edits it with the same editor Studio uses, against a real marketing page in a frame at any reference width. No public page reads it, and nothing copies a changed file into an authored, draft or published composition; the stored section is the only source of what a page draws. The engine's classes (`vd-intro`, `vd-actions`, `vd-item`, `vd-demo` and the like) name no business; GildOps' look styles them inside its frame.

**Demonstrations and cracks** (owner decision, 2026-12-24). A piece can show a product at work: a `demo` is a title and up to six items, each a line of words with an optional symbol from a closed set, a quieter detail and an optional gold mark, arranged as a call, a board of cards in columns, the steps of a rule or a day's agenda. The mark picks out what the composition follows from piece to piece (one customer's enquiry, say), so gold stands for connection inside the pieces as well as between them. A demonstration is an illustration made of text the document holds, drawn by the engine; it is not a picture of a screen, and its example words are the composition's own. A seam is gold unless the document marks it a `crack`: a faint hairline in the page's ink (`--composition-crack`) that no gold fills, which never moves, is the same at every progress and never carries a glint. Cracks let a composition carry its fracture out into the page around the pieces, while gold stays where pieces meet.

**Connections and shared lines** (added 2026-12-25 for the structural continuity experiment). Every line a composition draws is the boundary between two of its pieces, in the one grid each width has, so a component's internal division, its edge and the lines in the page around it are the same lines by construction and stay aligned at every size of that width; pieces of the `ground` material are the page itself, and the lines among them are cracks. A join's style is chosen for each pair of pieces at each width: Studio switches it between gold and crack, and redrawing a width, splitting a piece or removing one keeps every join's style by its two pieces (a split piece takes its parent's joins; a new join is gold unless both pieces are the page, where it is a crack). Glints go only to gold seams. Cracks fade from nothing at the composition's outer boundary to full strength over its outer 8% across and 12% down, so the lines in the page dissolve into the page beyond the composition rather than stopping at its edge. In a **connection** (`motion.behavior.mode: "connect"`) nothing moves and the composition has no tracks: the gold runs out from one piece (`motion.behavior.origin`), each gold seam filling in order of how near it comes to that piece's area, nearest first, seams at the same distance together, the last whole by progress 1; until its gold fills, every gold seam is drawn as a crack, so the line is already in the surface. The development lab (`/dev/compositions`) opens a third document beside the two starting documents, the structural continuity experiment (`features/dev/composition-continuity.json`); no page, template or Studio starting point reads it.

**Connected sections** (added 2026-12-25 for continuity experiment 2, the shared geometry network; GildOps' own site only, like compositions). A website section of kind `connected` holds `{ document }`, a `gildops.connected-sections` version 1 document (`lib/domain/public-site/connected-sections.ts`), and keeps three things apart. *Layout*: one to three adjacent full-width sections (`bands`), each as tall as its content and with its own background (`page`, or `tint`, a faint tint of the page's ink) reaching the window's edges; inside each, up to four ordinary content components, the registered ones a composition uses, in twelve columns (`span` and optional `start` at medium and wide widths; narrow screens stack them). The readable content is held to `canvas.contentWidth` (at most 1440px) and the lines to `canvas.maxWidth` (at most 1920px), two separate limits: content width is never a share of the composition's width. A component is a `panel` (a surface whose title rule runs side to side and is its divider) or `plain`. *Geometry*: a network of up to 24 lines (`network.paths`), each gold or a crack and drawn at the widths it names, so a narrow screen can take its own route; a line runs through up to 12 points, each a named anchor on a component (its corners and the middle of each side; a panel's divider ends; a demonstration's item rows, at the row's start), the composition's left or right side or a section's top or bottom (both level with the neighbouring point), or a point of another line (a branch, drawn only where that line is). From one point to the next a line goes straight, at any angle, or turns once, across then down (`across`) or down then across (`down`). Anchors are resolved from where the components actually are, measured in the browser, so the lines follow the layout at every width; nothing is stored as coordinates, and nothing in a document is a selector, markup, style, script or address. *Animation*: the gold sets out from one anchor (`motion.origin`) and travels along every gold line it is joined to at one speed as the reader scrolls (`motion.scroll`, whose window may extend above the window's top, since connected sections are often taller than it), through each branch as it reaches it, with a bright head at its front; a line is gold up to where the gold has reached, and a faint crack beyond, and it runs back as the reader scrolls up. A line that reaches the composition's side fades into the page there. With reduced motion, held still, or after the scroll the network is drawn whole; without JavaScript the sections and their content are shown and no line is drawn. Studio's inspector lists the lines with their routes in words, switches each between gold and a crack and the widths it is drawn at, chooses where the gold starts and each component's columns, and exports the document; routes themselves are edited in the file. Files import through the section library. The development lab's network page (`/dev/compositions/network`) opens the starting document (`lib/domain/public-site/visual-documents/connected-sections.json`) with the same inspector. `app.connected_document_problem` repeats every rule.

**One source for each heading and action** (owner decision, 2026-12-24). The words in a composition belong to that composition section. A composition whose intro is a level-one heading opens its page and takes the place of the page's hero: a page holds at most one opening and no hero beside it, which Studio and the database both refuse otherwise. Authored links stay internal paths and anchors with no query string, so a document can never carry a product, plan or purchase parameter. Where a page has commercial actions of its own, an intro may ask for them (`pageActions`) instead of a first link: on a served product page they are that product's catalogue actions (`StartActions`), decided by its commercial state exactly as on the code page, and the intro's own links follow them. Elsewhere the intro's first link leads as before. A known limitation: the homepage assembly's link pieces repeat the product-group headings of the sections below them, until a piece can be bound to a section's own words.

A website section of kind `composition` stores a document as `{ document, source, overrides }`. `source` is `null` for an independent copy, or `{ templateId, version }` naming one saved version of a composition template; `overrides` lists the parts changed here (`OVERRIDE_UNITS`: name, canvas, each fragment's label, material and content, layouts, materials, gold, light, motion). Template versions never change once saved, so editing a template never alters a draft or published revision that uses it. Update to a newer version takes the newer version and keeps what was changed here: each overridden part, and for content only the pieces whose words differ from the version the section was made from. Update never discards authored work: if the newer version removes a piece whose words were changed here, it is refused with that piece named, and Detach keeps them. Detach makes the section an independent copy that no later version reaches. Composition sections and templates exist only on GildOps' own site (the `gildops_marketing` experience) for their first release. That is a rollout decision, not a security boundary: Studio's section library marks the kind `limitedRelease`, and the database refuses composition sections and templates on any other site. The security boundaries are the website's own: only a member who may manage the public site writes sections, drafts or templates (`require_public_site_manager`); templates belong to one organization behind forced row-level security with no direct grants; a template reference must name a version the same organization owns; and the database validates every stored document. Opening compositions to other businesses changes only the rollout checks; nothing in the engine, format or schema is specific to GildOps beyond the gold seam's field name (`gold`). Exported files are the bare document; importing validates it in the browser and again in the database, and always adds a new section to the open draft.

Two lighting effects are separate. **Illumination**: one `LightingController` in the marketing layout gives every composition on the page a light value from its distance to the reader's focal line, and the broad reflection on its surfaces and seams sits where that line crosses it, so the brightest part of the page follows the reader while geometry stays still. **Shimmer**: once scrolling settles, the most focused composition's selected seams carry a short travelling glint, which stops when scrolling resumes. Values are written as CSS custom properties, never React state; one observer and one throttled scroll listener serve the page. With reduced motion, or without JavaScript, both are static.

`MarketingHomepage` (`features/marketing-site`) reads the published sections with the product inventory into a view model. The opening is a composition: a composition section once one opens the page, and until then the code hero, its copy on open ground beside a cluster linking to the three product groups below it. The product groups, the process and the trust statements are plain sections drawn by the shared renderer, so gold is reserved for the compositions that show a repair (owner decision, 2026-12-24); each product group keeps its anchor (`#tools`, `#ai`, `#connected`), and its products are still matched to the inventory by destination. The closing band is one dark region entered by a seam. Words, links and order come from the published revision. A section whose content does not fit its composition (an unknown destination, a product from another group, a different number of items) keeps `SectionView` exactly as authored, so nothing is dropped or given claims it did not make. Every other marketing page keeps its reading layout and draws a closing action as the same composition (`ClosingSection`, `features/marketing-site/closing.tsx`); there is no standalone fracture artwork anywhere.

**Every page is authored, with a built-in page as its default** (owner decision, 2026-12-25). Each route of GildOps' website besides the homepage and the legal pages (`SERVED_PATHS` in `lib/marketing/pages.ts`: Products, Dialer, Sales, Operations, Customer Service, How it works, Integrations, Pricing, Contact and Talk to us) has a built-in page made of the sections Studio edits, with its words from the product inventory. The route (`ServedPage`, `features/marketing-site/served-page.tsx`) draws the published revision's page at that path when it has one marked `complete`, and the built-in page otherwise. Studio lists the built-in pages under the website's own; Edit copies one into the draft, and Use the built-in page takes it out again. A copy is the website's own from then on: a later change to the built-in page or the inventory's words does not reach it, and its claims are no longer checked against the catalogue by the tests. A page made by hand at one of these paths is not served, since only a copied one is `complete`.

The Dialer's opening could be authored before the rest of its page could (20261224110000). A `dialer` page without `complete` is still served as it was, its sections followed by the built-in rest; Edit the rest in Studio's page inspector copies that rest into the page and completes it.

What the pages hold is made of these kinds besides the original ones. `faq` (questions and answers, which are also the page's FAQ structured data) and `details` (facts in six layouts) belong to every website, as do a hero on a tinted panel, a hero or closing action without a first link, and a **link name** (`anchor`) on any ordinary section, which `#name` in a link reaches; a page uses each name once, and `products`, `how-it-works` and `contact` stay with the kinds that already carry them. Three things are GildOps' own site's alone, which the database enforces: `offerings` lists products with authored words, while each one's name and actions come from the inventory and one that cannot be had yet is only asked about; `live` places a working part (the plans from Finance, the integrations from the connector catalogue, the contact form, the call-back form), of which the revision holds only the name; and `pageActions` on a hero or closing action leads with the product's own actions on that product's page. A working part its route exists for is drawn at the end of the page if the section placing it was removed, so `/demo` always has its form. Studio's canvas shows a working part's name; a private preview shows the plans and integrations and only names the forms, because sending one would file a real enquiry. The legal pages stay in the code until their text is confirmed.

Composition sections are authored in Studio as visual documents (above). The homepage's code hero draws an authored hero section until a composition opens the page; the closing band draws an authored closing action everywhere, in a colour the site's frame can change. None of this applies GildOps' look to tenant websites.

What Studio can and cannot change on GildOps' website:

| Authored in Studio (the revision) | Code-owned (the source revision) |
| --- | --- |
| Every page but the legal ones: which sections it has and their order, each section's words, items, links and layout, its SEO title and description, how it moves; each composition section's whole visual document and its template version | The built-in page a route draws until then; which composition draws each homepage section and when content falls back to the shared renderer (`homepage-model.ts`); the geometry, seams and lighting of the code hero and closing band; gutters (`globals.css`, `marketing-site.css`) |
| What is said about each product on the page that lists it | Each product's name, page, menu line and commercial availability, which decides its actions and is never displayed (`lib/marketing/content.ts` against the catalogue); the contents of the Products menu |
| Where the plans, integrations and forms stand | What they list and ask |
| The site's look; header links and main button, the Products menu shown or not, footer columns, palette, closing band's colour | The layout of the header and footer, and which pages a link in them can lead to; `Log in` and the legal links |
| Brand logo and lettering, public profile tagline and contact details (Organization Settings) | Privacy and Terms |

A composition section is visual editing: its geometry, materials, gold, light and motion are authored in Studio and published with the revision, with no source change or deploy. Outside composition sections, editing content is not visual editing: a change that needs a different composition for a shared section or a material outside a document is a code change, shipped by deploying a new source revision.

Studio draws GildOps' site as visitors see it. The database names each site's **experience** (`gildops_marketing` for the site platform settings name as GildOps' own, `organization_website` for every other), and `ExperienceView` (`features/public-site/experience-view.tsx`) is the one place the private surfaces choose a renderer from it: the revision preview, Studio's Dashboard thumbnail, the editor canvas and template previews. It uses the components the live surfaces use: `MarketingFrame` with `MarketingHomepage` for GildOps (`MarketingFrame` is also the `(gildops-site)` layout's frame), `SiteView` for a business. GildOps' site serves its homepage at `/` and each page in `SERVED_PATHS` at its own route, through `published_gold_page`, whose slug list must match it. Any other page in the revision is previewed in the same frame with the shared sections, and the preview says whether the page is served at the GildOps root. Inside a preview frame the light is the stylesheet's static one; the `LightingController` runs only where the frame owns the window.

**The page stops for its pieces** (owner decision, 2026-12-26; mended look). On a window of 1000px or more the page is driven by the scroll rather than moved by it (`page-camera.ts`, `cameraOf` in `mended-surface.tsx`): it travels to a composition, stops while the pieces come home and the gold is laid, and only then travels on. Scrolling stays native, the page's height says how far there is to go, and a link, a focused control and the browser's own find still land where they point. `motion.scroll.hold` is how many windows of scrolling a composition holds the page for; absent, about one, more when its pieces land in turn. The closing form arrives the same way, as the last piece, and what its place says before that is the live section's `gap`. On a narrower window the page scrolls as usual and each piece comes in from its nearer side once it is in view itself, because there they stand in one long column. It comes in its own time rather than the scroll's (`LANDS`, `land`): its place stands open long enough to read what is missing, then the piece slides home, however fast the page was swiped; a piece already passed is simply home. With reduced motion, everything stands whole. A frame of scrolling writes only the elements that are on their way (`choreograph`, `move`): their paths are read from the stylesheet once, when the page is measured, because an inherited progress restyles everything inside every piece. A machine that takes more than 25ms a frame while the page moves is given a coarser drawing.

**Openings of the product pages.** In the mended look the built-in Dialer, Sales, Operations and Customer Service pages open with their own words beside what a business already has and the one piece it is missing (`mendedPage`, `home-starter.ts`). Other looks keep the ordinary opening, and a page edited in Studio is whatever was published.

**How a page's stone is broken** (`presentation.stone`, all optional). `cut` breaks it another way, `fractures` (`none`, `few`, `many`) is how many small breaks leave its cracks, and `cracks` replaces the ones worked out. A crack starts at a share of the way round a named piece and ends on another piece or at an offset in hundredths of the page's width; a small break starts on another crack. Each follows what it is attached to, and goes when that is removed. They apply from 1000px; narrower pages work out their own.

**The published homepage** is Studio's starting homepage in the mended look, published by `20261226190000`, which replaces only a homepage migrations still owned. Later changes are made and published in Studio. The seed for a new GildOps site (`app.default_gold_homepage_sections`) is still the earlier one.

**A closing with its form.** A closing action directly followed by a live form section is drawn as one passage, the words beside the form. The starting homepage ends this way, with the consultation request.

**The page seen whole** (GildOps' homepage). `presentation.overview` holds a heading and a line of text. In the mended look, on a window of 1000px or more, the surface draws back after the last composition until the page's sections stand together beside those words, then draws in again on what follows (`overviewOf`, `mended-surface.tsx`): the page's own HTML and the drawing share one camera, scrolling stays native, and every composition is held whole meanwhile. What follows begins inside the overview's own foot, so no bare stretch is scrolled past. On narrower windows, in the other looks, with reduced motion and without the surface, the words are an ordinary passage between two sections.

**How a page moves** (owner decision, 2026-12-25). Any page of any website may choose how its sections hand over to each other and how they arrive; compositions are not needed for it. `presentation.flow` is `stack` (each section holds once it has been read and the next slides over it), `sideways` or `fade`; `presentation.entrance` is `rise`, `slide`, `grow`, `unfold` or `wipe`, and an ordinary section may set its own, or `none`, in `motion.entrance`. Compositions and connected sections own their motion and refuse it. Absence is the default and is never stored: a page that says nothing draws exactly the markup it drew before. `SectionFlow` and `SectionPlace` (`features/public-site/section-renderers.tsx`) mark the page for every site, `CompositionMotion` drives it, and `globals.css` holds the look. Scrolling stays native: a flow only holds a section in the window with sticky positioning, and a section taller than the window is read to its end before the next takes over. A flow runs on a window of 64rem or more. Below that, with reduced motion, in print or without JavaScript, sections follow one another as usual and nothing is hidden: the server's markup shows every section, and only the controller, in a browser, makes a section wait. A keyboard or a link to an anchor brings its section into the window. Studio's canvas, thumbnails and template previews stand still; Preview moves. The controller is mounted by the page that owns the window (`HostedPage`, `ExperienceView`, the marketing frame), and by a business's website only when its page moves.

The shared section renderer is the same for GildOps and for a business's website, so its defaults are the plain ones: hero actions form a row that wraps only when they do not fit; sections sit a little over half a screen's worth of spacing apart; capabilities, process steps and trust statements are ruled rows and columns rather than boxed panels, so the one dark closing band keeps its weight. A GildOps-only treatment (motion, palette) hangs off `data-marketing-page` or the frame's `data-marketing-site` scope, never off the renderer.

---

## Metadata and search

Public pages should intentionally manage:

- page title;
- description;
- canonical URL;
- robots behavior;
- sitemap inclusion;
- social metadata;
- structured data only where the visible page supports the claim.

Do not emit structured-data claims that are not true in visible content.

Private or transactional surfaces should normally be excluded from search indexing.

Examples include:

- auth;
- portal;
- proposal sessions;
- booking confirmation;
- draft preview.

---

## Draft preview

Preview must not make draft content discoverable as published content.

Where preview uses a token/session, it should be:

- unforgeable;
- scoped to the intended site/revision;
- expiring where appropriate;
- `noindex`.

Draft preview and public rendering use the same rendering implementation, so preview does not become a second website renderer: every private surface draws a revision through `ExperienceView` (see *GildOps' own look*), and authoring chrome wraps sections without changing them. Visual previews are isolated viewports at reference widths (Desktop 1440, Tablet 768, Mobile 390), so a page's own breakpoints and container queries apply.

A preview shows three different things, never under one number: the **content revision** (Studio's numbered snapshot, and where it stands against the published one), the **source revision** (the Git commit of the build that drew it, from the deployment's `VERCEL_GIT_COMMIT_SHA`; "Local build" elsewhere) and, outside the application, the **deployment** a hostname is assigned to. A preview is drawn by the build serving the preview, which is the one serving a hostname only when that hostname points at the same deployment. The revision preview of GildOps' site names its build; which deployment serves `gildops.com` is read from the deployment provider (`docs/deployment.md`).

---

## Attribution

Public acquisition/intake should preserve enough evidence to understand how the inquiry arrived.

Potential attribution facts include:

- first landing path;
- referrer;
- campaign/UTM fields;
- form/source identity;
- submission time.

Attribution belongs to the inquiry/marketing/CRM relationship according to domain ownership.

Do not make analytics cookies or third-party scripts the only source of operational attribution.

---

## Consent and privacy

Public intake should collect only information needed for the stated task.

Where consent is required, record the specific purpose/context rather than one universal boolean.

Do not silently reuse transactional contact permission as promotional consent.

Retention and legal text must reflect actual business/legal policy rather than generated placeholder claims.

---

## Legal documents

Legal content should be publishable as explicit versioned documents when GildOps reaches the point where accepted/effective versions matter.

A legal-document model should preserve:

- type;
- version;
- effective date;
- published body;
- supersession relationship;
- acceptance evidence where acceptance is required.

Do not treat repository Markdown as the long-term acceptance ledger.

Legal wording itself requires appropriate review outside the software architecture.

---

## Performance

Public experiences should prioritize:

- fast first render;
- stable layout;
- optimized media;
- caching of immutable published revisions;
- bounded third-party scripts;
- no unnecessary operator application bundle.

A public website should not require loading the entire authenticated GildOps operator application.

---

## Accessibility

Public surfaces follow the same accessibility baseline as operator UI.

Pay particular attention to:

- form labels and validation;
- keyboard navigation;
- focus management;
- heading hierarchy;
- image alt text;
- color contrast;
- responsive reading order.

---

## Public-web verification

For a public-web change, verify the relevant combination of:

- hostname resolution;
- published vs draft behavior;
- unknown-route behavior;
- noindex behavior;
- external-session access;
- public write scoping;
- responsive rendering;
- form submission;
- booking privacy;
- metadata/canonical output;
- provider/domain readiness.

Browser verification is required for user-visible public flows.

---

## Anti-patterns

Do not introduce:

- a separate Customer/Organization copy owned by the website;
- public table grants broader than the task requires;
- tenant-controlled provider verification state;
- arbitrary HTML/script as the default Studio content model;
- mutable published revisions;
- path string as the only page identity;
- public preview accidentally indexed;
- custom-domain resolution that trusts an Organization ID from the browser;
- live websites that depend on Google Drive or another import source being reachable;
- operator shell/navigation on public customer pages;
- marketing vocabulary that silently changes canonical operator ownership.

---

## Document boundaries

This document owns:

- public-surface architecture;
- Studio website publication model;
- public domains/hostnames at the product boundary;
- public media boundary;
- public authentication/session context;
- SEO/indexing/metadata rules;
- attribution/privacy architecture;
- legal-document publishing architecture.

Provider implementation details belong in `docs/integrations.md`.

Security enforcement belongs in `docs/security.md`.

Hosted configuration belongs in `docs/deployment.md`.

## Marketing acquisition

Tracked Marketing Form links append `campaign_token` and optional `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` to the canonical `/forms/{publicKey}` URL. Hosted, website and embed Form clients forward these values through the existing public submission action. The database validates the token against the owning Form and active Campaign, writes the exact published revision through `app.record_form_submission`, preserves attribution context and creates one inquiry in a single transaction. A per-attempt request UUID is reused on retries and rejects mismatched payload reuse. A forged or inactive token refuses the submission without partial writes. Untracked Forms continue their existing submission path; no historical reclassification occurs.

## Website agent conversations

A website agent deployment resolves from the published site and an active agent's explicitly selected version. The widget records the inbound message in Communications before requesting a reply. The Python runtime resolves the effective thread version, published knowledge and bounded visitor history; it executes no private business tools. Only the provider machine role can persist generated replies. Missing runtime, runtime failure or an explicit visitor request records a human handoff rather than claiming a delivered AI answer.

The Communications Website inbox supports claim, staff reply and resolution. Handoff and claim stop automated responses; an open widget polls bounded public history for staff replies. Visitors remain anonymous; this flow does not silently create Customers or Support Cases. The live widget preview in agent configuration sends real messages and says so. Enabling a deployment is configuration evidence, not proof that a model/provider has passed an integration test.
