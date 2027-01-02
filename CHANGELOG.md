# Changelog

This file records **meaningful shipped changes by actual date**.

It is not:

- the roadmap;
- an implementation diary;
- a list of every commit;
- an architectural decision archive.

Use:

```text
docs/roadmap.md
→ what comes next

docs/decisions/
→ why durable architecture changed

Git
→ exact file/commit history
```

Dates use ISO format:

```text
YYYY-MM-DD
```

Entries describe the product or operational change, not every file touched.

---

## 2027-01-01

- **The Dialer on a phone is one page.** The call stays in view with the Call list, Contact details and Call history as sections that open around it, in place of the switcher. Standard/Focus, Pop out and the number field's keypad are not shown there. At every width the empty number field no longer shows an example number that read as one already entered.

## 2026-12-29

- **Contacts is one panel.** Tabs, search, Filters, View and Add contacts sit on the list itself, and everything else, settings last, is in one ⋯ menu. The row of buttons above it is gone.
- **The sidebar hides under the page.** The toggle slides the page over it and back, and nothing in it changes. Settings → Display still offers keeping its icons.
- **A page's name is no longer cut short in the bar** when there is room for it.

## 2026-12-28

- **How a business looks is all in Studio.** App & brand now has Look, Words and Public profile; Branding, Words & navigation and Appearance are gone from Settings. Old links still arrive.
- **One look per business.** Style, corners and background are set once for everyone. Each person keeps light or dark, density, motion and their sidebar in Settings → Display.
- **Words show as you type them**, on a picture of your sidebar. Pages can be renamed, not reordered.
- **The sidebar can be hidden completely.** Settings → Display → When the sidebar is closed. In All destinations, a workspace's name now opens its dashboard.
- **Email, password and booking address change in a dialog**, one step at a time. Country, language and time zone are lists to pick from.
- **Settings is grouped as You, Business, People and System**, with Invitations beside Members.
- **Ask the Agent to mark contacts.** "Set these contacts to leads" now works: it finds them, shows how many it covers, and marks them once you approve. Database update `20261228160000`; apply it before deploying.
- **A Google Sheet of up to 50,000 rows stays in sync.** The limit was 500. A range without a last row number, such as `Contacts!A1:Z`, takes in rows added later. Changes to contacts still wait for your review.
- **An import of any size finishes.** Preparing and importing tens of thousands of rows used to stop part way, and Import had to be pressed once for every 100. Now a large file is prepared with its progress shown, and one Import runs the rest in the background. It can be stopped and started again without importing anything twice. Files up to 25 MB upload, compressed on the way. Database update `20261228150000`; apply it before deploying.
- **Leads shows every lead.** CRM → Leads lists every contact marked Lead, however they arrived, with new website enquiries above them. Add or import leads there. Past enquiries are under Enquiries.
- **Mark many contacts at once.** Tick contacts, or filter Contacts or Leads, and use Mark as… to set a lifecycle or temperature for all of them. Database update `20261228140000`; apply it before deploying.
- **Filter by industry, province and source status.** Each is offered when the business has that field.
- **An imported lead status means something.** Active or Follow up makes a new contact a Lead, Interested a warm Lead and Uninterested a cold Lead. Bad data goes to Needs review. Contacts already here are not changed.
- **Do not call is respected.** A contact marked Do not call is skipped when adding to the call list, and the Dialer refuses its number. A call it made to you can still be returned. Database update `20261228130000`; apply it before deploying.
- **An import reads yes and no as written.** "False" in a Do not call column was saved as yes. Contacts imported before this keep the wrong mark until they are repaired. A province is now kept when the row has no address or city.
- **A call floats beside your work.** Away from the Dialer, a live call is a small card in the corner. It minimizes to the name, the clock, mute and End call, and opens out to the contact's details and a note, which is saved even if the call ends first.
- **An incoming call says who it is.** It shows the contact's name, or the number, and goes away when the caller hangs up before you answer.

- **Workflows shows everything that runs for a business.** The ones that come with its features now sit beside the ones it wrote, drawn step by step with links to the settings behind each step. Without Automations, they open from the workspace's Configure menu.
- **A run explains itself.** It says what started it, what each step did and whether its message was delivered. A brief database fault is tried again; nothing that may have been sent is sent twice.
- **Customer portals and card payments follow the Plan.** A business whose Plan includes them no longer needs an old module switched on, and one without them, or whose subscription lapsed, stops offering them. Payments already started still settle. Database updates `20261228100000` and `20261228110000`; run the preflight first (`docs/deployment.md`).
- **A test subscription never opens a paid product in production.** Each deployment declares its billing environment.
- **Creating an opportunity works again.** The database refused every new one since opportunities could name their lead. Database update `20261228120000`.
- **The website no longer says a rule can update a customer.** No rule step does.
- **Platform staff see whether scheduled work is running**, under Reliability → Workflows.

## 2026-12-27

- **Workflows run for every business whose Plan includes them.** Before, a business entitled only by its Plan could switch a workflow on and it never ran. Such workflows are now switched off and marked "Off for review", so none starts by surprise. Database update `20261227140000`; run its preflight, then apply it before deploying.
- **Losing Automations or good standing stops workflows, queued messages and connected tool calls.** Nothing is deleted, and nothing missed is sent when access returns.
- **Online booking follows the Plan too.** A customer can still see and cancel a booking they already have if the business loses it.
- **Jobs made by a workflow or a booking get their checklist**, and the timeline names the stage and the workflow that moved a job.
- **Only a real change to a job can start a workflow.**

- **On a phone, every missing piece can be read before it is filled.** An open place waits until it has been seen, then its piece slides in, however fast the page is swiped.
- **The mended website scrolls smoothly.** A frame of scrolling moves only the pieces on their way instead of restyling everything inside them, the page follows the wheel more closely, and a computer that cannot keep up gets a slightly coarser drawing.
- **Forecast in Finance → Planning.** One set of assumptions (price, leads, share won, share who leave, hours, costs) drives sales, work, cost and profit figures for twelve months. Prices can start from a saved offering, competitor prices keep their source, and each save is kept as a revision. GildOps only for now. Database update `20261227130000`.
- **The header holds only Agent.** On a phone its other buttons left no room for the page's name. Activity, Help for this page and Finish setup are in the account menu, Team and Connections are in Settings, and an account that stopped working is listed on the Dashboard under Needs attention.

## 2026-12-26

- **Every enquiry becomes a lead in CRM.** Anyone who answers an enquiry form on your website is listed under CRM → Leads, with or without a campaign. Qualify makes a contact from what they wrote, then an opportunity or a job. A form can be set not to make leads; feedback forms start that way. Marketing's Leads page moved here. Database update `20261227110000`; apply it before deploying.
- **Sales can be traced back to where they began.** An opportunity links to its lead, a job to its opportunity or lead, and a subscription to its opportunity, so a payment can be followed back to the first enquiry.
- **A usage cost is recorded at the right rate.** Adding a price for one part of a call or text no longer changes the recorded price of the whole. Database update `20261227100000`.
- **Studio opens on pictures of what you publish.** The website, the app, the customer portal and the booking page are shown as they look, each with its state and one way in, beside one list of what to do.
- **App & brand in Studio.** A business sets how its own app looks (style, corners, spacing, background) beside its logo, colours and typefaces, and sees them on the app, the portal and the booking page. Each person's Appearance starts from it and changes only their own app. Database update `20261227120000`.
- **Costs shows what is missing.** Finance → Costs → Coverage lists every kind of usage with its suppliers, its cost per unit and which rates are missing. A missing rate is added in place, other suppliers of the same service are compared, and a cost can be added or removed. Rates are typed as ordinary prices. Database update `20261227090000`.
- **The mended website stops for its pieces.** The page holds still while they come into place and the gold is laid, then scrolls on. The consultation form arrives as the last piece. On phones and tablets each piece comes in as it is reached.
- **Pieces on their way throw a soft shadow.** The hard grey edge and the double line around an open place are gone, and what an open place says is gone before its piece reaches it.
- **Every GildOps page is part of the stone.** Dialer, Sales, Operations and Customer Service open on the one piece a business is missing, and lists, questions and closings are cut from the same slab.
- **Cracks can be edited in Studio.** Move, add, remove or reweight a crack or a small fracture on the page itself. They follow the pieces they are attached to. Database update `20261226230000`.
- **You can create a receptionist and talk to it.** New agent starts from one of seven templates. A voice agent has a greeting, languages and a voice chosen by listening, and Test agent holds a live conversation with the saved draft in the browser. A test cannot send, book or transfer anything, and telephone calls are not answered yet. GildOps adds its ElevenLabs account under Providers and assigns Voice agent testing in AI Runtime. Each business has 60 minutes of testing a month. Database update `20261226200000`.
- **The website keeps every version.** Each save is a version with who saved it and when. Any of them can be opened, viewed or named at any time, and nothing has to be discarded first. Database update `20261226210000`.
- **Publish, or send for review.** Whoever may manage the organization publishes in one step, and unsaved changes go with it. The new permission to edit the website lets somebody edit and send a version for review without being able to publish it.
- **Private preview links.** Studio's Share makes a link to a version for somebody with no account. They can approve it or ask for changes, and the answer shows in Studio and on the Dashboard. Database update `20261226220000`.
- **Websites for clients.** A website can be started for a contact, with the client's own name, contact details and colour. It is private until it is handed over to the client's own account, where it is published.
- **GildOps' homepage is the mended one.** The published homepage becomes stone joined with gold, in the concept's scenes, white on a light screen and black on a dark one, with the consultation form at the end. The earlier one stays in the website's history, and an unchanged draft is brought up to date with it. Database update `20261226190000`.
- **The mended look keeps the site's header and footer**, and has a light and a dark stone instead of being dark on every screen.
- **Arrivals is always under the canvas.** It shows Play and Show finished on every page of GildOps' website, and says when nothing on the page arrives in pieces yet. Look and colours is now Look and material.
- **Starting Work from a retired item says so**, instead of a general error.
- **A retired item is no longer sold.** New subscriptions, plan changes, add-ons, quotes, direct invoices and prices added to Work refuse one and say so. Running subscriptions, accepted quotes and existing booking prices carry on.
- **An unused Work type can be deleted.** Its own stages no longer count as something using it. Work, catalog items, expenses and automations still do.
- **GildOps' first price list is gone.** New databases no longer start with its five retired plans and nine add-ons, and initializing GildOps no longer adds a second administrator role. Database update `20261226110000`.

## 2026-12-25

- **A page chooses how it moves.** Any page of any website can let each section slide over the last, move sideways or fade through, and any page or section can arrive by rising, sliding, growing, unfolding or being uncovered. Chosen in Studio's page and section inspectors and seen in Preview; phones, narrow windows and reduced motion scroll as usual, and a page that chooses nothing is unchanged. The database checks the choices as Studio does.
- **GildOps' website can be one mended surface.** Studio's Look and colours chooses what the whole site is made of: porcelain and gold as today, one slab of stone broken and joined with gold, or plain panels. The content stays the same and its geometry is worked out for each. Without WebGL the stone is drawn by the stylesheet. Nothing changes until a look is published.
- **The website editor is one continuous workbench.** Map shows every page of the draft at once, on the site's own surface, Edit is the canvas, and Preview plays the unsaved draft as a visitor would scroll it. Structure lists each composition's pieces, a chosen piece has the inspector to itself, words are typed over where they stand on the page, Arrivals shows and changes when each piece lands, and every change can be undone and redone.
- **The mended homepage follows the concept.** The starting homepage has the concept's four scenes: empty hollows say what is missing, pieces that touch slide in as one sheet and are joined with gold, before the end the page is seen whole from further away, and it closes with the consultation form set into the stone. It has its own typeface and buttons. Database update `20261225160000` comes first.
- **Pieces are moved on the canvas.** In a selected composition, drag a piece onto another to change their places, or drag a border to resize what meets it; the arrow keys do the same. A piece's content can stand at any side of it. The homepage can start from a new one that follows a customer's call through to the payment.
- **Every page of GildOps' website is edited in Studio.** Products, Dialer, Sales, Operations, Customer Service, How it works, Integrations, Pricing, Contact and Talk to us each start from the page the site already has: Edit copies it into the draft, and it can be returned to the built-in one at any time. Prices, plans, integrations, forms and each product's actions still come from where they are kept. The legal pages stay in the code. Any website also gains Questions and Details sections, a hero on a tinted panel, and a name for a section that links can reach.
- **GildOps' header, footer and colours are edited in Studio.** The header's links and main button, the footer's columns and the palette (light and dark) are part of the website's draft and publish with it, instead of being fixed in code. The built-in ones are the defaults: a website that changes nothing looks exactly as before, and any change can be returned to the built-in value.
- **The composition lab is named for what it does.** The development lab moved from `/dev/kintsugi` to `/dev/compositions`, and its files, components and style properties no longer carry the name of one look. No stored document or public page changes.
- **Connected sections (experiment).** On GildOps' own website, a section can be two or three full-width page sections of ordinary panels joined by one network of lines: from the page's edge through a panel's real divider, along its side, across into the next section at an angle, and branching to a row of another panel. The lines follow the panels wherever the layout puts them, narrow screens can take their own routes, and as the reader scrolls the gold travels along them from one point, a line at a time, and back. Readable content keeps its own width up to 1440px while the lines reach 1920px. Studio lists the lines, switches each between gold and a crack and the widths it is drawn at, and chooses where the gold starts; files export and import, and the database checks them as Studio does. In the development lab at `/dev/kintsugi/network`.
- **Compositions can connect without moving.** A composition can be a connection: nothing moves, and as the reader scrolls the gold runs out along its seams from one piece, nearest first, filling lines that are already there as faint cracks. Studio chooses where the gold starts, and switches each join between two pieces between gold and a crack at each width; redrawing, splitting or removing a piece now keeps every join's gold or crack. Cracks fade out toward the composition's edge, so lines in the page dissolve into the page around it. The development lab opens the structural continuity experiment beside the two starting documents.

## 2026-12-24

- **Compositions can show a product at work, and cracks that are not gold.** A piece of a composition can hold a product demonstration: a call, a board of cards, the steps of a rule or a day's agenda, written as words in Studio, with one item marked in gold. A seam can be a faint crack in the page instead of gold. Studio edits both, and the database checks them as it checks the rest of a composition. In a repair, the missing piece's empty place is now drawn under the pieces, so the piece covers it on the way in instead of showing through grey.
- **The homepage's product, process and trust sections are plain.** They are drawn as ordinary sections, without porcelain pieces or gold seams, so gold appears only where a composition shows a repair. Their words, links and anchors are unchanged.
- **The Dialer page's opening is authored in Studio.** GildOps' website can have a Dialer page of its own (slug `dialer`), with its own sections, draft, preview and publication beside the homepage's. Once it is published, `/dialer` opens with its composition, followed by the rest of the Dialer page as before. Until then, `/dialer` is unchanged. The Dialer's own actions stay its catalogue actions, a consultation while it cannot be bought, and a composition can put them first with The page’s own actions first. Publishing the Dialer page changes nothing on the homepage, and the preview says which pages are served at the GildOps root.
- **One main heading per page.** A composition that opens a page takes the place of its hero. Studio refuses to save a page with both, or with two openings, and so does the database.
- **Updating a composition to a newer template version keeps the words written here.** Only the pieces whose words were changed in the section keep them. If the newer version removes such a piece, the update is refused with the piece named, so nothing authored is lost; Detach keeps them. The section library calls the kind Composition. The composition editor no longer runs past the side of Inspector when a piece has a long name.

## 2026-12-23

- **The marketing site stops growing at 1920px.** The background still fills the window, but the header, page and footer stop at a 1920px composition width and stay centred on wider screens, and headings stop growing there too. Sections of running text and lists hold to 1440px, centred. Nothing changes at 1440px or narrower.
- **Kintsugi compositions are authored in Studio.** On GildOps' own site, a homepage section can be a composition that comes together as the reader scrolls: separated pieces assemble, with gold filling each seam as its two pieces meet, or one missing piece returns and the gold fills around it. Scrolling back reverses it exactly; reduced motion and pages without JavaScript show it whole. Each composition is a saved document, not code: Studio edits its pieces, shapes at each width, materials, gold, light, motion and width, holds the canvas at any point of the motion, and saves, previews, publishes and restores it with the draft. A composition can be exported to a file and imported again as a separate copy, or saved as a template whose versions never change, so a published page never moves when its template is edited. The database checks every document and refuses compositions on any other business's site. `/dev/kintsugi` edits the same documents in a real page at any width.
- **The marketing site no longer shows product readiness.** The Available, In testing and Not yet available labels are gone from the homepage, Products, the Dialer and the Sales, Operations and Customer Service pages, and so are the sentences that explained them ("still being tested", "when it can be set up for you", "When you can have it"); the consultation form no longer adds a readiness note, and Integrations no longer marks connectors Planned or Beta and lists only those a business can connect. A product that cannot be had yet still has no Get started or plan link and is only asked about. The homepage a new GildOps site starts from drops the same sentences; the published homepage is edited in Studio.
- **Every drawer can be resized.** New agent, New customer, tasks, calendar events, Finance and catalog forms, Studio panels and every other workspace drawer have the same edge handle as Agent, Help and Activity on a tablet or desktop: drag it, or use the arrow keys, and double-click to go back to the usual width. Each kind of drawer remembers its width in this browser. Phones are unchanged.
- **Sign-in always lands an existing member in their business.** A plan remembered from Pricing no longer sends anyone to found a new business: Pricing's Start links were followed by link prefetching, which remembered a plan nobody chose, and an administrator with two businesses was then shown the founding form with a paid plan. Every sign-in (password, Google, email verification, invitation) now lands in a business the person belongs to, after a valid invitation or an allowed return page; the remembered plan is read nowhere and is cleared from any browser that still has it, without touching sessions. Somebody with no business sees a GildOps welcome: set up a new business, join one by invitation, or talk to GildOps. Founding a business never puts it on a plan or starts a subscription; existing members found another only with New business in the app.
- **Plans are not bought on the public site for now.** Pricing lists GildOps' plans and add-ons with what each includes and no prices, and every plan's action is Talk to us. The old Start address goes back to Pricing and records nothing. Contact, How it works and the product pages no longer promise buying a plan there. Plan records, subscriptions, customer agreements, payment processing and entitlements are unchanged.
- **Offerings in Planning.** Finance → Planning has a third view, Offerings, for combining catalog items and custom planning components into one offering: quantities, one-time, monthly and annual prices, usage with included units and a price per unit (pay as you go with none included), direct costs, and included or optional components. Each component is independent, so one channel never requires another. It shows one-time revenue apart from monthly recurring revenue, monthly direct costs and gross margin, with missing costs shown as unknown, never zero. Included usage can be shared across a component or per unit purchased. Projected monthly revenue is always shown as its recurring base plus estimated usage. Offerings can be saved and reopened with revision history by people who can read costs and manage prices, and a component can take its one-time cost, and optionally a suggested price that stays editable, from a saved pricing scenario. Nothing in the catalog, a subscription or an entitlement changes.
- **Saved pricing scenarios.** A Product pricing estimate can be saved under a name. Each save is a revision that never changes and keeps everything needed to read it again: name, currency, inputs, all three strategies, the catalog price it was compared with and the figures the database worked out, which must match the figures shown or nothing is saved. History lists every revision with who saved it and what changed, Restore copies an earlier one forward, Revert changes puts the screen back to the saved revision without saving, and Compare sets two or three revisions side by side, from any scenario found by search or page. A catalog price that changes later stays as it was saved until Refresh catalog price shows the change and saves a new revision. Two people saving the same scenario at once cannot overwrite each other, and unsaved changes are never discarded without asking. Reading saved scenarios needs the permission to read costs and changing them also needs the permission to manage prices; Manager and Sales keep the unsaved calculator. Saving changes nothing a customer buys or pays.
- Browser test sign-in waits for the sign-in answer and its session, not a fixed time for the next page.
- **Reusable test environments.** Database and browser tests run on two standing disposable stacks, `gold_test_db` and `gold_test_browser`, through `pnpm env:run db|browser -- <command>` (`scripts/test-env.mjs`). It starts them, applies new migrations through the Supabase CLI, refuses migration drift (a changed applied file, another branch's migration, an out-of-order one), holds each for one run at a time with stale-lock recovery, and starts and reuses the browser test server. Unused services are off, and `infra` is never touched. Unit, component and static files now run several at a time while database files stay one at a time. AGENTS.md and `docs/testing.md` set two verification levels: routine development and milestone or release.
- Isolated browser runs that name a business the operating organization put every Platform plan's catalog links back afterwards, and their cleanup does so after an interrupted run, so the next run no longer stops on `platform_plans_price_book_item_id_fkey`. Without a record, the cleanup refuses rather than remove rows that moved in with a plan item.

## 2026-12-22

- **Finance → Planning.** Pricing estimates have one place. Product pricing estimates what a service costs to deliver and prices it at three target margins (Conservative, Balanced, Premium) side by side, with a price build-up chart and a comparison table; it replaces the planner that sat inside Financial reports. GildOps' package simulator moves here from Economics → Packages; a business offered one view sees no switcher, and switching views keeps what was typed. The old Packages address is removed. A business needs the Price book or Quoting for Product pricing.
- Annual prices are compared as monthly equivalents, with the contracted price, the monthly equivalent and the cash collected up front shown separately; one-time fees are never counted as monthly revenue. The package simulator names its price basis and says when a price is not recorded rather than using the other.
- The Finance Dashboard shows what the business's Finance features and the member's permissions allow, and reads nothing else: an Expenses-only business sees expenses by classification, a subscriptions business sees recurring revenue, and a business with no Finance feature sees that Finance is off. Saved layouts are kept.
- Issuing a subscription invoice by hand needs both Subscriptions and Invoices. Pricing Work and sending a proposal need Quoting; recording expected costs on a catalog item needs the Price book. Accepting a proposal, card settlement and refunds are unchanged.
- Help adds articles on pricing a service, monthly and annual prices, and simulating a package's margin.
- A priced line on Work is always a copy of a catalog price: no one can write one with a typed amount, pricing Work by hand needs Quoting and the permission to price, and online booking still prices the Work it creates without Quoting, once, at the price in force when it was booked.
- Product pricing is laid out for the decision: assumptions beside the price build-up, a sentence comparing the chosen strategy with its neighbour, and a strategy table that stays in step with the chart and the keyboard. Changing the currency or clearing the estimate asks first and names what would be cleared.
- The package simulator never shows a missing rate as zero: a cost with a rate missing reads Unknown with the known part beside it, contribution and margin wait until every rate is recorded, and the notice links to where the rate is recorded. A confirmed zero says so. Usage sensitivity draws direct costs by usage as labelled bars with one sentence on what maximum usage costs; the candidate table appears only when there is more than one price to compare.
- Finance's sidebar, its pages, direct links, Finance search and Help's Open actions agree on what a business and a member may open: Quotes, Invoices and Payments follow their Features on a direct link too, and Planning is offered only where one of its views is. A Dashboard chart with nothing to draw keeps its heading and says so.
- Help's Contact GildOps Support is a full-size button in the page header, large enough to use by touch.
- The rest of Finance follows the Features a business holds, as invoicing already did. Building a quote from the catalog needs Quoting; adding or changing a one-off catalog item and its delivery type need the Price book; recurring items and their prices need Recurring items; managing subscriptions needs Subscriptions; emailing an invoice needs Invoicing; and expenses need Expenses. A business whose Plan includes these no longer needs an old Billing purchase, and a business whose Plan leaves one out, or that switched it off, loses that one only. Settlement reported by the payment processor is unchanged.
- The package simulator in Finance → Economics → Packages is rebuilt as a modelling workspace: assumptions beside the results, headline revenue, direct costs, contribution and margin, candidate prices side by side, every usage profile in one table with a chart, a cost breakdown that adds up to the totals, and the calculation shown on request. Max allowance now prices every allowance in full instead of a draft's expected usage; storage costs in another currency are converted in each row as well as the total; seats and numbers stay at the scenario's count in every profile; an add-on's allowance is no longer counted twice for a business's agreed price; and a missing monthly price, usage price or exchange rate makes the result incomplete instead of reading as zero. Candidate prices are typed one per field, and an amount such as "299," is refused against its own field instead of being saved as zero. A Custom profile takes quantities for one simulation without saving them, and results read "Based on current rates".
- Currency and time-zone choosers no longer swap a text box for a select when the page becomes interactive, which discarded anything typed before then; the same select is shown, disabled until it can be used. In the *All destinations* layout a workspace's landing is headed with the workspace's name under `Dashboard › Finance` (ADR-064 point 11, now accepted); the other layouts keep their Dashboard heading.
- Expenses can be linked to the contact, Work item, Work type or marketing campaign they were for. The expense inspector lists these related records and opens each one the viewer's role can read; members who manage expenses link and unlink them. A link carries no amount, so totals count each expense once, and linking an expense to a Work item does not change that Work item's recorded costs. The rules for future cross-workspace links are recorded (ADR-071). Expense correction lookups and their uniqueness rules now lead with the business, as the database conformance check requires.
- Knowledge revision history now reads the index that already keeps revision numbers unique; a second index on the same columns, which only slowed every save, is removed. The database conformance check now recognises a permission passed to a shared checking function, such as `knowledge.publish` for publishing, archiving and restoring a Knowledge article from archive.
- Invoicing follows the Features a business holds. Issuing an invoice (from Work, directly, from an accepted proposal or for a subscription period) and recording a received payment now need the `invoices` Feature, in the database and in Finance, Work and a contact's proposals alike, besides `invoice.issue` or `payment.record`. A business whose Plan includes invoicing can now issue without an old Billing purchase; a business whose Plan leaves it out, or that switched it off, can no longer issue or record payments, even by calling the database directly, and keeps reading what it already issued. Businesses with no Plan keep invoicing through their founding Billing term. Payment-processor settlement is unchanged.

## 2026-12-21

- **Help for this page.** A question-mark control beside Activity opens product Help for the page you are on, at every width: the articles written for that page first, then others from its workspace, with a search over all of Help. Articles read inside the panel, so a draft, an open record, Agent and a call stay as they were; Back returns to the same results. Activity and Help share one panel, so opening one replaces the other. New articles cover Support cases and queues, Marketing campaigns and leads, Conversations, and Calendar and Schedule, and the Knowledge article's Open action now goes to Library → Knowledge rather than Files.
- Library → Knowledge holds a business's own articles: procedures, manuals, policies and training material. Writers save drafts, publishers publish them, and members read published articles; editing a published article makes a draft that members do not see until it is published. Every revision is kept, an earlier one can be restored as a new draft, and archived articles leave the list and search but keep their history. Three new permissions (View, Write, and Publish and archive knowledge articles) are added to existing roles. Articles are internal only: not public, not visible to GildOps staff, and not read by AI agents. The website list agents answer from moves to Knowledge → Websites. Needs migration `20261221100000`.
- Help & documentation is grouped by product area with search as you type, and each article shows related articles and when it was last reviewed. Its Open action appears only when you may use the feature. Eleven new articles cover members and invitations, importing contacts, the Dialer and call list, callbacks, business numbers, Work items, quote to delivery, invoices and both kinds of Knowledge.
- A long breadcrumb no longer hides the current page's name; the ancestors are shortened first.

## 2026-12-20

- Every row of the collapsed sidebar is clickable over its whole box. On the icon rail, the last destination above each workspace break showed a text cursor and ignored clicks over most of its lower part, because the hidden workspace heading sat on top of it; the heading now has no box on the rail, and a rule with even spacing separates workspaces.
- The sidebar's layout is chosen in Settings › Appearance › Sidebar navigation only: *Default navigation* and *This browser*. The account menu no longer carries layout choices. The layouts are now called One workspace at a time, Keep workspaces visible and All destinations; saved choices are kept, and an account with no saved default now sees the layout it actually uses (All destinations) chosen.
- A business has one Internal Assistant: the agent in the Agent drawer, in Work and everywhere else. Enabling a second is refused by naming the one that answers, and every other agent's page links to it. The drawer's Context names the agent, and for someone who manages the business Agent settings opens that same agent in AI with Back to the page they came from, its selection and tab included. Verified on a disposable local stack with `qwen3.5:9b`: from Work types, the review's findings, one approved cleanup Work item, and that item opened in Work, all answered by the configured agent.
- Settings → Administration lists Connections, MCP servers and Secrets & keys as three destinations, each under its own permission, instead of one Connections page with tabs. MCP servers moved to `settings/mcp`; its old address redirects.

## 2026-12-19

- A business with a website elsewhere can take bookings without code. A verified domain connected to the new Booking page surface opens the booking page at its root, and Settings → Domains hands out a booking embed code that places the booking page inside any site, sized to fit, with the booking confirmed in place.

## 2026-12-18

- The Agent can review a business's Work types: for each, how many Work items use it and how many are open, the catalog items, workflows, staffing and checklist steps that name it, and whether it is archived or bookable online. Test-like and similar names are flagged as clues to check, and what it cannot see is stated. The types it read are listed beneath the answer, each opening in Work types, and the drawer's Context names the Work type selected on the page.
- The Agent can draft one Work item for a person to review in the drawer: they edit the title, steps and what done looks like, choose the Work type and stage, and approve it or cancel it. Approving creates exactly one Work item under their own permission, even if pressed twice or retried, and links to it; someone who cannot add Work items cannot approve one by any route. Nothing else changes.
- An agent's page shows what the Agent drawer runs next (business, version, job, what it reads and may suggest, and whether a model is assigned), can put the latest version in the drawer, and can test it in a new chat. Agents choose which suggestions they may make.
- AI, Agents and Where agents answer now open to a business that has the assistant, instead of waiting for outside-app tools; AI → Tools still does.
- Grok can answer: xAI joins Anthropic, OpenAI and Google in Administration → AI answering, where a key is added, checked by listing its models, and assigned to a capability.
- A local or self-hosted model's thinking can be limited with `ASSISTANT_REASONING_EFFORT`; the recommended local model is now `qwen3.5:9b`.
- Studio's website editor has one toolbar: the revision and its save state on the left, Desktop/Tablet/Mobile and full screen in the centre, the actions and both panel toggles at the edges. The form and portal editors share it.
- A stale website draft can be set aside from its alert: Edit revision N instead discards it (it stays in history) and opens a new draft from the published revision, after confirming.
- Website Structure now runs Header, pages, Footer. Navigation is edited in the Header inspector instead of a separate drawer. The Footer shows the public profile's contact details, including the phone number, and links to where they are changed. The selected section lists its heading, items and actions, each opening its field.

## 2026-12-17

- Contacts Activity now opens the organization feed filtered to Contacts, with a contextual header and Back. Activity shares the inspector header and resize controls; Insights and other support drawers support resizing, expansion and phone fullscreen presentation. Widths stay in this browser under account-scoped semantic keys, and covered drafts remain mounted.

- Each number now records which outbound calls it may place: return calls and callbacks, calls to customers, and sales calls. The defaults follow its purpose: main, reception and support numbers place no sales calls, and a sales number places all three. A manager can change any number's uses, so a business that runs on one number can allow everything on it.
- Existing numbers took their purpose's defaults and nothing was switched off. A general number now places no sales calls until a manager decides. The Numbers list flags each general number waiting for a decision, and the fix is to allow sales calls in that number's Usage section.
- The server, not the person calling, decides what kind of call it is. A callback, or a call to someone who rang the business, is a return call and prefers the number they rang. A call to a customer is a customer call. Everything else is a sales call. A number that may not place the call is refused with the reason, and another number is never put in its place.
- The Dialer's Call from shows each number's purpose, the kind of call and why Automatic chose its number. A number that may not place the call is listed and marked, and a chosen number that may not place it is held with the reason instead of being replaced.
- A manager can pause outbound calls from a number, with a reason, and resume them. Calls into the number and calls already in progress carry on.
- Numbers has search and filters, and opens each number in the side drawer with sections for General, Usage, Assignment, Routing and Status. The number's own page has the same sections and its recent calls.
- The number a call is placed from is now checked by the database, not only by the screen. The calling service also refuses to ring anyone into a call from a number other than the call's own, or anyone the call did not record first, so transfers and added participants keep the call's number. Members can no longer write a call's room into the call history directly. Tested on a local database with a simulated carrier; no real carrier has been used yet.

## 2026-12-16

- A caller nobody has linked to a contact can now be called back. Schedule callback works from the Dialer after a call, from call history and from the call record, without creating a contact: it names the caller (or Unknown caller), the number they called from and when, and takes a date and time in the business's timezone (In 15 minutes, In 1 hour, Tomorrow, Custom), an owner, a required reason and optional notes. A time the clocks skip is refused rather than moved. The callback is on the Dialer's call list with the caller's number and is found by that number or the reason; Call back rings only the number the call came from, through the existing permission to ring a caller back.
- Scheduling a callback no longer moves a contact's existing call list entry without asking: the entry is shown and moved only when the member chooses to. A contact may have a callback for each call they made beside their ordinary entry; scheduling the same call twice, or by two people at once, ends with one callback, and a completed or cancelled callback is never reopened by a repeated request. Two calls from one number stay two callbacks until someone links them.
- A callback can be completed, rescheduled, reassigned and cancelled with a reason; a call placed for it that nobody answers keeps it open. A missed call stops awaiting review once a callback is scheduled or a member marks it No further action, and its recorded status is unchanged. The call record shows the callback with its state and offers Record outcome for missed calls and Create contact. Linking a call to a contact now needs View contacts as well as placing calls, and carries the call's open callbacks to the contact.
- A business with the Dialer and without Tasks works its callbacks on the call list; Home counts each callback once, under CRM's tasks for a contact and under Communications otherwise. A carrier's stand-in number for a withheld caller is no longer a number anyone may ring back.
- A call placed for a callback is now counted as an attempt wherever it is placed, from the Dialer in Standard or Focus and from the pop-out window, and is recorded together with the call, so neither exists without the other. The pop-out follows the entry chosen on the page, a typed number never counts against a callback, and an entry that was closed meanwhile is refused instead of called. The call record's Call back and Home's callback items open the Dialer on the callback itself.
- Create and link, on the call record and in the Dialer's contact details, makes a contact from a call and links the call in one step, using CRM's own form started with the caller's number. Contacts already using that number are offered to link instead, and nothing is merged. The call's callbacks keep their time, owner, reason and attempts.
- Auto-advance no longer prepares a callback before it is due. When nothing is left to prepare it says how many entries remain to choose by hand.
- Callbacks now need the Dialer in the database as well as on screen: a business without it (never bought, lapsed, or switched off) cannot schedule, change, complete, cancel or call a callback by any route, while its callbacks, notes and call history are kept and come back unchanged when the Dialer does. Ordinary tasks and the carrier's call updates are unaffected.
- Call history in the Dialer has Call back. It prepares the return call next to the history without placing it, uses the call's own callback when it has one so the call counts as its attempt, and asks which entry is meant when the number is on the call list more than once.
- Every page drawer has one anatomy: a 48px header with Back, the title, a compact status, contextual actions, Expand and Close in one row; tabs or a path under it when needed; a body that alone scrolls with a slim scrollbar; and a footer whose actions stay in reach. Close no longer floats over the content.
- Drawers can ask for a compact, standard, wide or expanded width. Beside the page they aim to leave it 640px: an expanded sidebar collapses to its icon rail while drawers are open when that is what makes room, and comes back when the last one closes, without changing the saved sidebar choice or overriding a toggle made meanwhile. Otherwise a drawer narrows, and it overlays rather than leave the page under 480px. At tablet widths they overlay; on a phone they are a sheet above the keyboard, or fullscreen under the header for record inspectors. Configure panels and the contact and invoice inspectors can be resized from their edge (by pointer or keyboard; double click restores) and expanded over the content area without losing what was typed; their width is remembered in this browser for each kind of drawer and each account. Work settings opens wide; the contact and invoice inspectors open standard.
- Drawer footers share one order: actions about the record at the leading edge, then the secondary and primary actions at the trailing edge, filling the width on a phone. The contact preview labels Type and Lifecycle separately and puts All opportunities and View all activity at the end of their section headings; the invoice's facts balance in two or four columns by the drawer's own width, its number and standing are in the header once, and the email settings link sits on its own line.
- A drawer can go deeper without opening a second drawer: the contact preview's Call opens inside it, and Back returns to the contact.
- Unsaved input in a drawer is tracked per form, so one form saving or closing never clears another's changes. Switching support modes, or pressing an open mode's button again, asks before discarding a changed Configure form; Back asks about the view it leaves. Call wrap-up keeps Cancel and Save outcome in its footer, keeps what was typed after a refusal and asks before discarding notes.
- Expense retries now verify the submitted operation and fields before returning a prior posting. A changed draft cannot silently reuse an already committed request, including a reversal whose reason changed.

## 2026-12-15

- Finance → Expenses records organization expenses through a guarded review/confirmation flow, with per-currency classification totals, searchable/filterable 25-row collections and an inspector with linked correction history. Corrections, reversals and reclassification preserve original postings. Organization categories can be created, renamed and archived without changing historical classifications. Dedicated financial-record permissions and the Expenses feature gate both application and database access independently of invoicing and operator supplier costs.

- Library → Sources lists every source, 25 to a page, newest first, with "1–25 of 1,153" and Previous and Next. The page is in the address, so a refresh, Back or the Sources breadcrumb on a source returns to it. Before, a business with more than 1,000 sources saw only 1,000, and a source past that point opened as not found.
- A connection's resources are counted and paged in the database, so its totals, application counts and pages cover every resource, not the first 1,000.
- Library → Sources compares sources in one table: type, account, availability, synchronization, last synced and first seen, in the business's time zone. It searches, filters (service, account, application, type, availability, connection, synchronization, first-seen and last-synced dates) and sorts in the database before paging, keeps the view in the address through a source and back, and shows each filter as a removable chip with Reset. A source on a disconnected or failing account never shows as available. Same-named accounts are told apart. Import appears only on sources that can be imported.
- Imports on Sources pages on its own, 10 to a page, and shows the destination, the start time, and skipped and failed rows on every screen size; partly imported and failed runs are marked.
- A connection's resources list those needing attention first, then available ones, then those disabled or no longer found. Its status line appears only while filtering ("31 of 33 resources match"); the pager owns the range. A page past the end opens the last page.
- A source's page uses the standard page frame, with its type, account and any availability problem in the header and its sections on separate cards.
- Sorting Sources by type follows the names shown (Google Calendar, Google Sheets, Uploaded CSV…), across every page, not the stored type codes.
- A failed synchronization shows what went wrong in plain words and what to do (for a sign-in that no longer works, Open the account), never the provider's raw reply.
- A source on a connection that is still connecting or needs attention shows Connection unavailable rather than Available.
- Vendor logos shown more than once on a page keep their colours; on phones the Google Calendar and similar logos were drawn flat.
- Automated database and browser tests run only against a test database declared disposable (`GOLD_TEST_STACK=disposable`) and refuse the working local database before connecting.
- Calendar's Day and Week views show the hours once, in a column down the left that stays in place while the days scroll sideways. Before, every day repeated the hour labels in its own column. On a wide screen the week now opens on its first day; the board scrolls to today only when today would otherwise be off screen.

---

## 2026-12-14

- A connection's page is easier to work with. Its resources can be searched by name, filtered by application (Google Calendar, Drive and Sheets for Google Workspace, with their marks) and by type, and are paged; each opens its Library source page, and Drive and OneDrive items show the folder they sit in after the next check. The overview shows the account with its compact mark and the dates in the business's time zone; the comma-separated scope list is replaced by permissions in words, grouped by application, with the exact scopes in a closed disclosure. The strip of every catalogue application is gone: only applications the account granted or where something was found are listed, marked Partial or Planned where GildOps does not fully support them.
- Connecting, checking a connection and switching the assistant's access confirm in a toast; the permanent "Connected." card and the "Checked." line are gone, and a refresh no longer repeats the message. A check whose sign-in works but whose listing of resources fails now says so in an alert instead of reporting a refresh.

- The continuous sidebar's list has a slim scrollbar (no track or arrows) that no longer squeezes the collapsed rail or adds a sideways scrollbar. Its selected row drops the dark left edge and heavy gray fill for a faint tint, a semibold label and, on the rail, a heavier icon; hovering a row is lighter than the selected tint.

---

## 2026-12-13

- Calendar has its own permissions: see the calendar, add events (and change one's own or those assigned to one), change anyone's, assign events, and configure connected calendars. Existing roles keep what they could do. Events can be assigned to a member, and every event records who made it, who it is assigned to, whether a person, the assistant or synchronization acted, and whether it started in GildOps or in Google. Changes appear in Activity.
- Google calendars can now be written to. On a calendar's Library source page, a person who may configure calendars chooses Import only (the default), Publish only or Two-way, the workspace it belongs to and, for Two-way, what happens when an event changed in both places: ask a person, where it was created wins, or the latest change wins. New events can be kept in a chosen Google calendar; the event panel shows whether it is in step, waiting, in conflict or failing, with Keep this version, Keep Google's version and Send again. Repeated sends never create duplicates, and an event changed in Google is never overwritten without being read first. Existing Google connections must reconnect to allow writing. Not yet verified against a live Google account.
- Saving, cancelling, choosing a version in a conflict and Send again now confirm with a toast that tells a change recorded in GildOps apart from one Google has received. A refused event save keeps what was typed.
- The shared divider line now draws; it had been invisible wherever it was used, including the workspace header beside the sidebar toggle.
- Calendar can show events from import-only Google calendars (Connected calendars filter); recurring Google series are counted, not shown. Events can be all-day. The assistant can propose an event, created only when the person confirms.

---

## 2026-12-11

- Every operator chooses how navigation is arranged: *Focus on one workspace* (the established layout) or *Keep workspaces visible* (the unified layout, until now a GildOps staff preview). The choice is the account's default across businesses, and a browser can keep its own layout for that account, with Use my default to return; the account menu changes it on the page in view. Both offer the same permitted workspaces, by the same names and in the same order, each opening its own Dashboard: in *Keep workspaces visible*, Automations and AI are now groups of their own beneath the operating workspaces instead of sitting inside Studio, which keeps its own Overview, Experiences and Settings. In the focused layout the workspace heading now switches workspace directly: CRM ▾ → Finance opens the Finance Dashboard, from the sidebar, the collapsed rail or the phone's location menu, without going through Home.
- New accounts get a short, skippable personal setup on their first visit to a business: both navigation layouts drawn from their own workspaces, then the appearance controls, with Use defaults. It opens over the page they arrived at, so an invitation or a link is kept. Settings › Appearance has a Navigation section and reopens the setup. Existing accounts are not asked.
- The navigation layout and visual style choices are one shared choice card: a radio with the selected fill and focus outline, moved with the arrow keys, whose layout picture can be seen but never focused or followed.
- Choosing a density no longer changes corners, shadows or text size on an account with no saved visual style; it changes spacing and control height only. Resetting appearance no longer clears the navigation choice.
- On a tablet, the first workspace page after signing in now draws the icon rail straight away instead of an expanded sidebar that collapses once the page has loaded.
- Opening a link to a business page or personal Settings while signed out now returns there after sign-in, with its record, view and filters. This covers password, Google, and sign-up with email verification. Personal setup, when due, opens over that page. Only operator paths are accepted, a business's pages only for its members, and the page's own access rules still apply; an invitation still comes first, and a sign-in with no link lands on Home as before.
- Navigation layout samples no longer prefetch their links, and a single choice card can now be disabled.
- Test runs refuse a partly named database stack before connecting, so a run aimed at a disposable stack can no longer fall back to the working database for some settings; `GOLD_TEST_STACK=disposable` also refuses the working stack outright.

---

## 2026-12-10

- Provider and integration logos now cover the newer App Library families, Vercel, Supabase, Cloudflare, Google Business Profile and Microsoft Outlook/Calendar and Excel. App Library uses the same local SVG marks as Connections instead of loading vendor logos from an external CDN.

- The Dialer is one panel with a stable centre. The Call list is on the left and collapses from its own header to a narrow rail. The current call is in the centre: the chosen contact with Deselect beside them and Dial a number beside their number, or a number to type, then Call; during a call the person, clock and controls stay in that place, and after hang-up the outcome and notes are written there instead of in a drawer. The right-hand pane has two tabs, Contact details and Call history, so looking something up never moves the call. Call history moved there from the accordion beneath the console, with its filters as one row of compact selectors that change the address without reloading the page. The header row holds only what changes the whole Dialer: Ring this browser for incoming calls, Standard/Focus, Pop out and the settings menu. A number nobody is linked to can be linked to a contact from the pane after a call.
- Ringing this browser for incoming calls is a real on/off choice, kept per business in this browser between visits. Placing a call no longer registers the browser for incoming calls, and switching ringing off during a conversation applies to the next incoming call without ending the current one. The idle telephone no longer reports Connects when needed; the Dialer says Connecting… only after Call and names a blocked microphone as something to fix.
- A call's own page leads with its outcome and contact, then the recording and timeline, with its facts, who was on it and linked Support Cases beside them, instead of opening on Support Cases. Linking an unknown caller searches contacts on the server rather than loading every contact into a dropdown, the outcome form has visible labels and asks for a length only for calls written down by hand, saving an outcome says so wherever it is saved, and Call back is offered when the call would be accepted. Support Cases on any record is a compact panel with its count in the header and a one-line empty state.
- The API's handler files are grouped by who calls them; nothing a person, provider or scheduler sees changed, and every public address is the same. `apps/api/api/` now holds `webhooks/` (by provider, then channel: `stripe/`, `twilio/voice/`, `twilio/messaging/`, `resend/`, `voice_agent/`), `tasks/`, `commands/` (by workspace), `public/` and `internal/`, and an architecture test holds each handler to the check its folder implies. The two carrier-callback helpers six handlers borrowed from the voice status handler moved to `app/providers/twilio/callbacks.py`, and a handler may no longer import another one. The rule and where a new endpoint goes are in `docs/architecture.md`.

## 2026-12-09

- Members can be suspended, restored and removed from Settings → Access → Members. A suspended or removed member loses access to the business on their next request, whatever sign-in they already hold; a suspended member keeps their role for restoring, a removed one holds none and stays only as a name on history. Adding or inviting a removed person again brings back the same membership. Every permission check, organization list, picker and call route now counts active members only, new work cannot be given to an inactive member, and a suspended or removed member's phone number assignments are released (the numbers stay with the business) and the website conversations they claimed go back to Human requested, so another team member can pick them up. The rule that someone can always manage roles now counts active members and holds when two managers change each other at the same moment. The GildOps operating-organization bootstrap no longer reactivates a suspended or removed membership or moves an admitted member off a role that already holds what it asks for.
- Telephone input accepts domestic and formatted numbers with an explicit Canada dialing default, preserves international country codes, and validates/submits E.164 using shared numbering metadata; contact writes, dialing, transfers, routing and shared form consumers repeat server validation. Deselect contact and Manual call clear prepared Call task attribution without changing the Call list or a live call. The forward matcher migration recognizes legacy domestic contact values without rewriting records.

- Organization Providers views and nested number acquisition retain Organizations navigation for staff who can manage organizations; provider-only staff keep their authorized Infrastructure entry and no organization-management links. Provider resource identifiers are masked with deliberate Copy access, telephone numbers use the shared display format, and recorded resource status is read-only alongside the provider-specific lifecycle controls. Resource presentation excludes arbitrary configuration and generated secrets.
- Staff find a telephone number for a business by place, on a page of its own beneath the organization's Providers view instead of a dialog. In Canada they choose a province or territory, a numbering region and a preferred area code, for local and mobile numbers alike; when the preferred code has nothing, the same region's other area codes are searched automatically (514, then 438 and 263, for Metro Montréal) and nothing broader is mixed in. Wider places that do have numbers are offered as separate searches. Number types are the ones Twilio lists for the country, voice is always required, numbers needing a registered address are not sold, and an empty answer, a carrier failure and a partial result are told apart. The search is the page's address, so it survives empty results, errors and retries.
- Twilio's monthly price is shown beside numbers only, estimated in GildOps' operating currency at the Bank of Canada's daily rate with Twilio's own amount beside it; the purchase still confirms and re-checks Twilio's amount. Bank of Canada rates are recorded in `platform_fx_rates` by `apps/api` alone (`20261208200000_bank_of_canada_exchange_rates.sql`, new `/exchange-rates` route), where Finance's existing cost reporting can also use them.
- The Appearance preset now reaches the headed groups that were still drawn flat on the page. These are an organization's Providers, Integrations and Failures views in Administration, platform Failures, Twilio subaccounts, a legacy line item, and support access. Outside Administration: call and phone-number detail, a contact's overview, an opportunity, work-item sections, CRM and Finance search, Finance costs and economics, the package simulator, Library sources, messaging and email configuration, and setup proposals and history. Each such group is on the shared card, and its small uppercase label became a section heading.
- Nothing on an operator page is laid bare any more. Dashboard chart panels and the Schedule and Calendar board follow the preset like cards. An empty table keeps its frame. Studio's editor panes are shared cards. A contact's and a work item's tabs sit on a card. So do the setup proposal review, a Finance subscription's tabs and work-type configuration. Pages whose only content is a notice or an empty state put it on a card too. A reporting period or record facts moved into the page header. The page background keeps only the page's frame: header, navigation and tabs, a collection's toolbar, count and pagination, and form buttons (docs/ui-system.md, Cards).

## 2026-12-08

- The web app's folders were reorganized; nothing a person sees changed. The `packages/` directory is gone: the UI primitives live in `apps/web/components/ui`, the Appearance preset registry in `apps/web/lib/design-system.ts`, and the form and website schemas beside their domains (`lib/domain/forms/schema.ts`, `lib/domain/public-site/schema.ts`); the unused `@gold/types` and `@gold/config` were removed. `app/` now holds only route files: every Server Action, form and route-local component moved into the feature that owns it, and nothing in `features/` imports from `app/`. The Administration workspace's screens and use cases are named for it (`features/administration`, `lib/application/administration`), and the navigation registries and shell projection share `lib/navigation/`.
- Screens and Server Actions no longer query the database themselves; each query moved unchanged into a named function in `lib/domain`, and an architecture test now keeps it that way. Browser tests moved to `apps/web/tests/browser` with descriptive names (for example `work-w1` is now `work-dashboard-and-items`); the web root keeps one Playwright config and the run variants live in `tests/browser/configs`, where six single-purpose configs became one `standalone.config.ts` with a named group each.
- The Appearance preset now reaches every operator page alike. Every table sits on a frame that follows the preset (and gives way inside a card, panel or drawer), so list pages in Administration, Settings, CRM, Finance, Library, Automations and elsewhere are no longer flat. Hand-built boxes that looked like panels but ignored the preset, including the Support dashboard's case list, the Communications inbox list and calling settings, Studio's forms, templates and website bars, and the shared dashboard `Widget`, are now shared cards. On phones a table's rows are one divided list on the same frame instead of separate bordered boxes, and Calling settings groups are titled with ordinary section headings rather than small uppercase labels.
- A card, panel or tile inside another one no longer adds a second shadow, which removes the card-in-a-card look in Home's Business performance.
- Settings groups use the shared settings card everywhere: Branding, Public profile and Schedule configuration now match General, and Branding uses the full page width for its editor and preview. Record tabs on Assets, Locations and Resources sit on cards.
- Home's overview counts sit beside their labels in tiles sized to their content.
- Buttons follow the Appearance preset: flat in Minimal, a hairline lift in Layered and a soft lift in Expressive; ghost, link and disabled buttons stay flat. Administration's grouped sections (the overview, provider and Twilio screens, AI runtime, connectors, line items, account configuration and a business's usage) are shared cards instead of ruled-off groups.
- Selected items in the Setup step list, the inbox, Studio's form and site structure, form submissions and previews use the shared selection colour instead of the hover grey.

## 2026-12-07

- Every page has one address. The old addresses kept as redirects after earlier moves were removed: `/sales`, `/customers`, `/opportunities` and `/follow-ups` (now under `/crm`), `/fields`, `/pricing`, `/roles`, `/insights`, `/integrations`, the old Automations, Numbers, Finance configuration and Settings addresses, each workspace's calendar address (the shared Calendar takes a `?workspace=` filter), and the redirect list in `next.config.ts`. An old address now shows not-found inside the workspace.
- A published form has one public address, `/forms/{public key}`; the short `/f/` address and the readable `/forms/{business}/{form}` address are gone, and so is Studio's "Readable form link". A form at a business's own domain is unchanged. Customer portal pages are at `/portal/pages/{page}`.
- The web app's route groups are named for whom they serve: `(gildops-site)` for GildOps' own website, `(customer-pages)` for the pages a business's customers open, and `(sign-in)` for the sign-in screens. The website chat widget's endpoint is `/api/website-chat`.

## 2026-12-05

- Administration separates operating the platform from engineering it (ADR-062). The product, meter and connector registries moved into a Developer section, last in Administration's sidebar, under a new `platform.developer` permission that the database checks in every registry function and policy. Everyone who held `platform.catalogue` also received `platform.developer`; from now on they are granted separately. `platform.catalogue` keeps plan switch lists and starting templates, and Studio → Interface design now takes `platform.developer`. Old `administration/catalog` and `administration/integrations` links redirect to the same records.
- Starting templates are their own Administration destination. The product registry is one table with a Products, Modules and Legacy line items view strip instead of a card grid and a row of links.
- A connector app can be edited in place, is removed only after confirmation, and the features it supports can be added and removed (the operation existed with no control). Registry saves report with a toast, and every registry action proves the Developer permission before the database does.
- A business's Administration record shows the plan and add-ons it holds. The "Use as GildOps workspace" control, which could never appear inside Administration, was removed; the bootstrap stays available to deployment scripts.

## 2026-12-04

- Studio Home is recomposed on the shared workspace Dashboard: four summaries (Website, Forms, Responses, Booking), a restrained website thumbnail beside its publishing facts, and one entry point for each action; the explanatory sentences, the duplicate Edit website action and the separate Publishing panel are gone. Booking now opens the step that is missing: the feature switch while booking is off, Work types → Booking while no type is offered online, the public booking address while there is none, and booking management once set up. It never lands on an arbitrary work type.
- Work types has one trail level (Work › Work items › Work types; a selected type is named by its own heading), keeps the chosen tab in the address, and gains a Booking view listing every type's online booking. The Work items Configure rail no longer repeats the type switcher Work items already has.
- Communications, Finance, Support and Marketing Dashboards take their location from the shared resolver like the other workspaces; Communications now uses the shared Dashboard composition. Dropdown and popover triggers inside a dashboard panel no longer stretch to the panel's reserved height (Support's case filters were about 200px tall). The pricing planner's calculation notes moved into an info popover, and the Cloudflare domain records note is a short status.
- The UI copy check now also catches a sentence written as the fallback for a missing value, a subtitle written inside an expression and a sentence closing a panel after its content, and a composition test pins the shared owners of dashboards, status pills, Studio destinations, booking links and the Work types trail.

- The complete repository check runs again. The web TypeScript check had been reading stale route types from old local acceptance builds; it now ignores that build folder, and the three failures hidden behind it were corrected (a calendar-dependent Home fixture, a stale Administration source check and a Twilio subaccount uniqueness rule now scoped by organization, with one deliberate global exception named).
- Administration shows provider states in words everywhere (verification, credential type, resource status, check results, failure kinds, connector status). Twilio's Accounts tab uses the shared accounts table, and Edit account opens that account's settings drawer. Organization tables separate a calling account's provisioning state from its last comparison with Twilio, and Recent operations names who acted.
- An operator can schedule one observational check per provider account under an explicit, revocable delegation (ADR-061): verification and reconciliation on the automation clock, with Run now, pause, resume, change and revoke on the Twilio Dashboard. The delegation stops working as soon as its delegator loses provider authority or operating Membership; refused runs reach no carrier. Results say whether a check found nothing, found something to act on, could not complete or was refused; scheduled runs that could not complete or were refused also appear in Reliability → Failures.

## 2026-12-03

- Administration Dashboard prioritizes permitted operational metrics, findings and recent provider operations. Twilio opens a Dashboard scoped to the selected parent and exposes Resources from the existing inventory with direct organization number-management links.
- Provider accounts use guarded creation dialogs and shared security, account and lifecycle configuration across Twilio and generic providers. Existing deep settings, provisioning and destructive confirmations remain available.
- Human and authorized Agent verification/reconciliation share the provider application service. Sanitized structured results persist in the existing event ledger and can be reviewed through the shared Agent rail. Repeated check submissions reuse their retained result. Published tool grants and current operating platform authority are both enforced; credential Reveal remains human-only. Scheduled checks remain unavailable pending an explicit platform machine delegation contract.

## 2026-12-02

- Administration uses the shared workspace identity row with its shield icon and the common Dashboard icon. Sidebar alignment and collapse behavior match the other workspaces; breadcrumbs retain live platform permissions.

## 2026-12-01

- Administration provider-account credentials start masked and can be explicitly revealed by authorized platform operators, with audited disclosure and automatic hiding. Provider operations require operating-organization membership, redact echoed credentials and refuse parent accounts used as subaccounts.
- Administration opens a common Dashboard for every authorized operator. Its destinations respect platform permissions; health summaries and record links retain their independent access checks.
- Provider navigation, collection headings, breadcrumbs and organization tabs consistently use Providers; platform accounts and tenant Connections retain separate ownership.
- Administration uses shared record navigation, page/form frames, section headings and product metrics. Breadcrumbs omit sidebar groups without a landing page.
- Twilio preserves the selected parent across its workbench and refuses unavailable account selections without falling back. Reconciliation and new provisioning use that parent; existing bindings keep theirs.
- Organization record views enforce independent organization/provider permissions. Provider operators can manage infrastructure without organization-management tabs, and support sessions are clearly distinct from opening a business through Membership.
- Supported generic providers share an account collection and full account-settings route with masked credential disclosure; unsupported adapters remain unavailable. Historical catalogue items are labelled Legacy line items, with prices and economics retained in Finance.

## 2026-11-29

- Administration › Twilio has a Subaccounts tab. It lists every subaccount Twilio reports beneath a parent account as bound, orphaned, duplicate, unbound or closed, with its organization and dates. Each subaccount opens a page that reads it again, showing its numbers, keys, applications and this month's usage. From there staff rename, suspend, reactivate or close it after confirming exactly what is affected. The parent account is never touched.
- Several subaccounts carrying one organization's name are resolved in GildOps. Staff choose the one to keep and which of the rest to close. Every duplicate is checked again before it is closed, the kept one is recorded and finished, and each closure is confirmed by Twilio. A partial failure is reported per subaccount, and retrying repeats nothing. Closed subaccounts no longer block provisioning, and the binding's error is a short finding with a link to resolve it.
- Staff buy numbers for a business from its Administration page. They search by country, type, area code and voice or SMS, see the monthly price, and buy after confirming it. The number arrives with its call webhooks set and is recorded as the business's number. The page shows Twilio's numbers against GildOps' records, with register, set callbacks and release. The forms that took raw resource IDs are gone.
- Every confirmed Twilio operation is recorded in GildOps' own history, identifiers only.

- Provisioning a business's calling account records the Twilio subaccount the moment it exists, before its signing secret is obtained. A failed attempt no longer loses the subaccount, and a retry finishes it rather than creating another. A subaccount Twilio already holds under the business's name is recovered when it is the only one; two or more are refused and listed. Only one attempt runs at a time.
- A calling account is active only when its subaccount and signing secret, API key and application are all recorded; the database refuses anything less. Existing incomplete accounts are marked failed, and becoming active clears the last error.
- Twilio does not show a subaccount's Auth Token (its webhook signing secret) to a parent API key. Verification now records whether the parent credential can read it. Provisioning refuses to create a subaccount it could not finish, and the Twilio account page says which credential to store.
- Provision no longer reports "Provisioned" after a failure. Success shows a toast, and the page re-reads the account's status and last error after every attempt.
- An AI receptionist's transfer redirects the call with the business's API key, never with the signing secret.

## 2026-11-24

- Every operator page spaces its parts the same way: the page frame sets one gap between its regions (header, local navigation, toolbar, sections, working surface), following the Display density (12, 16 or 24 px), and no part adds its own margin. A page header with nothing visible no longer leaves an empty band above the content.
- Calendar and Work Schedule have one control band above the board: previous, Today and next, the period itself (which opens a day picker), the organization's timezone, the view, filters, and New event or New work. An empty period is the empty board, without a separate message.
- Library Files is a collection: Library's section tabs and Upload, which opens a dialog, share the header row; search, type, use and sort are the shared collection toolbar; and the file count, total size and unused files head the results. An empty Library shows one empty state. Library Sources' action reads Import a file.
- Page-wide period selectors on the Finance, Communications, AI, Automations and Marketing dashboards sit with the page's context, before its actions.
- Studio's website drafts record which published revision they were started from. A draft older than the live website says so, cannot be published over the newer revision without confirming that by number, and can be discarded; discarded drafts stay in history and can be restored. Restoring any earlier revision starts a new draft from it. Opening the editor, history or a preview never creates a revision, and the Dashboard's Review publishing & history opens history.
- Studio shows GildOps' own website as visitors see it: the revision preview, the Dashboard thumbnail and the editor canvas draw it with the marketing compositions the live site uses, at real Desktop, Tablet and Mobile widths. Previews of GildOps' site name the build that drew them.
- Website, page and section templates open in a full-screen preview with each page and three widths. The website, form and portal editors share one workbench whose Structure and Inspector panels resize, collapse and restore, with a maximized canvas.

## 2026-11-23

- GildOps can be bought without a consultation. Pricing lists GildOps' plans and add-ons at the prices Finance holds; a plan's Start leads to sign-up and founding a business, which is put on that plan as a GildOps subscription and customer. Plans are started monthly and charged in the plan's own currency, whatever currency the business works in; paying stays the checkout in Plan & usage, required before launch. The header and product pages lead with Get started. The consultation page is now Talk to us: GildOps' phone number when it has one, and a form asking GildOps to call back.
- A new business's starting point opens with Describe your business, which drafts its setup for review; templates and copying another business stay beside it.

## 2026-11-22

- Every business can sell subscriptions. Finance → Subscriptions is now part of Gild Finance: New subscription chooses one of the business's customers, a recurring item from Catalog & Pricing, monthly or yearly billing, the start and an optional end, the quantity and an optional agreed price. A subscription's record shows what it is for and pays, and changes it from a date (change item, add or end an add-on, agree a price or return to the list price, end the subscription); Invoice next period issues an ordinary invoice for each period once. GildOps sells its plans with the same subscriptions; subscribing a business's GildOps customer to a plan switches the plan on for that business and follows the subscription's dates. Existing plan holders and agreed prices became subscriptions and agreed prices with nothing recalculated.
- Usage has one price rule. A plan's usage prices are on its Catalog & Pricing record, and a usage price can be agreed for one subscription; usage is priced by the agreed price, then an add-on's, then the plan's. The hidden platform-wide prices were copied onto every plan and ended, so a business on no priced plan is no longer charged for usage.
- GildOps' Stripe invoices appear in Finance → Invoices as subscription invoices, with Stripe's number, lines, tax, payment, refunds and void state, each recorded once however often Stripe sends it. A business's billing managers see the invoices GildOps sent them, with what is owed and Stripe's page to pay or view each, in Settings → Plan & usage. Administration's product records link a plan to its Finance record only for members who price there. Forward migration `20261122000001`.

## 2026-11-21

- GildOps runs GildOps in one application. Administration is now a context of GildOps' own organization at `/organizations/{goldId}/administration`, drawn by the same shell, header, Agent, appearance and phone navigation as every workspace; the separate `/platform` application and its sidebar are gone, without redirects. Administration keeps Organizations, Product Registry (Products, Meters), Integration Registry, Infrastructure and Reliability (Failures, and a new Billing deliveries list), and has no plan, price, billing, usage-economics, vendor-rate or economics page.
- GildOps' money is managed only in its Finance. Plans and add-ons are created in Catalog & Pricing (New recurring item → GildOps plan or add-on) and their record now also edits what they switch on (for members with the Product Registry permission) and lists their subscribers. New Finance destinations: Subscriptions (every business GildOps serves, and each business's subscription with plan, add-ons, agreed price and Set up for checkout, allowances, terms, billing state and deliveries), Costs (supplier rates, usage costs, infrastructure costs) and Economics (portfolio, cost to serve per business, package economics with margin targets and usage assumptions). An organization's Administration record shows its ID and slug, lifecycle, service access and support, and links to its subscription and CRM customer.
- The `platform.commercial` permission is retired. Every database check that used it now asks for `subscription.read`, `subscription.manage`, `cost.read`, `cost.manage` or `price.manage` in GildOps' own organization; a member holding every platform permission but no Finance permission sees no subscription, agreed price or cost, and customer businesses never read GildOps' costs or other customers' records. Superseded plan, price, add-on and retail-rate functions, the product price list and the old-name price views are dropped. Administration reads which modules a business may use through a reader that returns module names without their prices. Forward migration `20261121000001`.

- Organization Home is tighter. Setup status moved from a full-width Home banner to a compact Setup control in the organization header while the business is in setup: its badge counts the required steps left, and opening it lists them with the progress and a link to Setup. It is not shown in Platform, on account pages or on the Setup page, and disappears after launch. The header's second Search button is gone (the sidebar Search is unchanged), and the refresh time sits at the end of the date line instead of its own row.
- Home's overview tiles share one size, fill the row, show a zero as 0, and drop the "Now" line from Contacts. Needs attention is a compact list instead of a one-column table: each row shows the record with its source, context and holder, its own status and any deadline on the right, and marks it as a task, a review or a problem. Studio drafts still being edited are no longer listed; a website revision in publication review is. Business performance appears only when it has period figures or Finance cannot be read, Recent activity sits beside it when there is room, and Home panels take the height of their content instead of reserving empty space.

## 2026-11-20

- Organization dashboards use the available workspace height. Empty panels keep a usable footprint as the window grows, and empty, loading or unavailable charts keep their selected plot height. Overview tiles stay compact and long dashboards remain scrollable on smaller screens.

- The GildOps marketing site expands with the browser at large desktop widths. Its header, product compositions and footer share fluid edge spacing; individual text blocks and inquiry forms retain readable line lengths.

- A Work type now shows what it sells and what doing it costs. Its new Pricing tab lists the priced items it delivers from Catalog & Pricing and links more, and each stage can carry an expected time and a cost per hour for the people and equipment busy in it. Each one-off catalog item opens its own page with the Work type that delivers it and its expected cost: its own cost lines (parts, materials, supplier charges) plus its type's stages, against its price, as an expected margin. Financial reports adds Expected margin by item and, per Work type, the month's finished jobs (average price, recorded cost and margin) beside the expected margin per job and on the work still open. A delivery done two ways, such as at the customer's or in the workshop, is two items delivered by two types. Expected costs are seen only with the cost permissions and change no quote, job or invoice. Forward migration `20261120000006`.

- A Work type with no stages no longer blocks Work items: the type selector stays, and one card offers Add Booked, In progress and Done or a named starting stage, the same choice New work, the type's Workflow and now the Work Dashboard give. Work items opens the first type that can hold work. Work type settings lost its uppercase stage labels and explanatory sentences, labels each stage's Order field, and shows Fields as its own entry for every work type instead of a tab under one type. New work's trail is Work › Work items › New work.

- Settings pages show `Settings › {Page}` in the bar (Access views `Settings › Access › {Page}`) and no longer print the page title again beneath it, as ADR-047 set out; New role, a role, a connection and MCP servers now start their trail at Settings, and Public profile is placed in Settings rather than Studio. Custom fields and Secrets keep their layout until the configuration review.

- Email sending reports what Check verification found beside the domain: verified, still pending with how many records are not yet verified, records not found, sending unavailable, or the provider's error. Only a verified domain is also confirmed with a toast; a check that went through no longer reads as success while the domain is pending. Domains are one card with each domain's status, when it was last checked and its one next action; DNS records appear beneath a domain only while it needs them, each with its host and value stacked and copyable, so a long DKIM value never pushes a control off screen. The page leads with the one next setup step and shows sender, reply and test sections only once they apply.

## 2026-11-19

- GildOps staff can try a unified sidebar (ADR-056) from Studio → Interface design → Navigation. In it, CRM, Communications, Marketing, Support, Work and Finance are groups in one sidebar: moving between them never replaces it, the group you are in opens and selects its page, and any group opens or collapses without leaving the page. Each group heading opens that workspace's Dashboard. Studio becomes a creation context gathering Website, Customer portal, Forms, Templates, the agent tools and the workflow tools, each at its existing address. Administration is unchanged. The page compares both layouts over the real navigation at desktop, rail and phone widths; Use unified navigation applies it to your own browser, and a header control returns to the current layout in one press. Only staff with the catalogue platform permission, inside GildOps' own business, can open the page or keep the preview on; every other person and business keeps the current navigation. Routes and permissions are unchanged. No database change.

- Repaired Finance → customer quote → Work: configured catalog pricing leads to quotes without prerequisite Work using existing proposal snapshots; accepted quote lines can initiate delivery without another charge, and linked services can atomically create independently priced Work. Work types support explicit selection, creation, rename and safe retirement with historical references retained. Contacts owns relationship-stage and contact-field settings; Pipeline owns opportunity-stage settings with one empty-state setup action.

- A translated import remembers its choices. The next source with the same columns, such as a fresh export of the same sheet, opens on Interpret your source with the earlier column choices, decisions, lifecycle, do-not-call handling and kept columns filled in. A decision carries over only for a reading that was offered before; a new one is proposed as usual. Another business never sees these choices.
- Library imports can fill the price book. A CSV or connected worksheet of items, such as an accounting system's product export, is read by its own column names into item name, price, unit and source ID; the person confirms the columns and the unit for rows that name none, and previews the first rows. Items are matched by the source's ID or by name: new ones are created, changed ones updated, unchanged ones skipped, and rows with no name, an unclear or negative price, or another currency are left out with the reason. Prices are kept in the business's own currency. Catalog & Pricing links to it. Importing items needs permission to manage prices as well as to import.

- Who may ring which number now answers only for the business being called from. Its database check, which `open_call` uses, had told any signed-in person who named another business and a phone number whether that business had the number on its call list or had received a call from it. It now answers only to a member of that business who may place calls; dialing itself is unchanged. Forward migration `20261119171617`.

## 2026-11-18

- New workflow is now its own page instead of a side drawer, laid out like the workflow workbench. It shows the four triggers the runtime supports, only the chosen trigger's settings, and a preview of the workflow's structure (trigger, then conditions that must all match, then actions in order). Phones get three steps that Back moves between. Nothing is saved until Create; switching triggers keeps each trigger's values and only the chosen one is sent; errors and refusals keep what was typed; leaving a changed draft asks first. Create makes the workflow switched off and opens it to add conditions and actions. Every New workflow button and Home's quick action open this page, and the old `?create=1` address redirects to it. No database change.

- Every page that asks before leaving a changed draft (New workflow, new work, the Studio editors, roles, the business profile, the customer service disclosure editor, the price book and dashboard layout editing) now also asks when browser Back or Forward would leave the page, in browsers that let a page ask (Chromium-based browsers today). Back and Forward within the same page, such as New workflow's phone steps, are not questioned.

## 2026-11-17

- Automations is now Dashboard, Workflows, Runs and Message templates. Opening a workflow shows it as a canvas on a wide screen or as a list of steps on a phone, both drawn from the stored rule; selecting a step opens its settings, and edits save through the existing rule commands and survive a reload. The chosen view and step stay in the address. The trigger is shown as fixed, conditions as "all must match" and actions in order; there are no branches or free connections. Checks show problems and the workflow's recent runs. Workflows also lists the automated work GildOps already does for the business (message sending, timed checks, connected tool calls, source synchronization, service update emails), each with where its settings and records live and marked as not editable; a business with no workflows still sees it. Platform → Failures lists the schedulers and callbacks behind that work for platform staff. The old Rules, Activity and rule addresses redirect. No database change.

## 2026-11-16

- Library imports can read a source as businesses and people. A row naming a company and a contact becomes a Company, a Person and the link between them with the role; rows that describe the same business become one Company. Addresses in name columns, locations in title columns, personal-looking business names, disagreeing details and source bad-data flags are held for a decision instead of being imported as they are. A historical do-not-call value is kept on the business as a restriction, never as permission to call. Each staged row shows what it is, whom it belongs to, what needs attention and the source values it came from. GuildOps Import Workbench `contacts_flat.csv` exports are recognized directly. Column-by-column mapping remains available.

- GildOps' homepage is now a composed page: each published section has its own arrangement of connected fragments, with real content in every fragment, gold seams only where two pieces meet, and a light that follows the reader down the page. A short glint runs along the focused section's seams once scrolling settles; both effects are static under reduced motion. Products keep their published wording and catalogue availability, and content that does not fit an arrangement is shown as authored. Every marketing page ends with the same composed closing band, the standalone fracture artwork is gone, and the header stays one row at every width, with the menu drawer below 1024px. Tenant websites and Studio are unchanged.

- Replaced GildOps' continuous page crack and zigzag section dividers with bounded, textured material panels, bevelled edges and raised gold joins. A restrained shimmer follows selected gold seams and stops under reduced motion; the treatment stays within the marketing site.

- Fixed TypeScript errors blocking deployment builds of translated contact imports. Staging uses the normalized row contract, and whole-source translation plans stay separate from custom-field normalization.

- The Kintsugi treatment now carries through every public marketing page, including product details, pricing, integrations, inquiry forms and legal pages. Shared section artwork keeps the gold repairs aligned, with quieter decoration around forms and legal copy; existing content and actions are preserved.

- GildOps' public marketing site now uses cool porcelain, charcoal and metallic gold. Fixed Kintsugi seams connect the homepage sections, with a gentle reflection and static reduced-motion treatment; published copy, product availability and consultation paths are preserved.

- The organization header now opens recent Activity in an independent responsive panel. It reuses timeline descriptions and attribution with server-side source/record checks, canonical links, bounded loading and explicit empty/error states; page Activity and Agent retain their own state. No unread or notification lifecycle is introduced.

- Calendar is now a shared primary destination beside Home, Search and Library, with workspace/source filters, explicit native-event workspace selection and legacy redirects. The CRM agenda and Work shortcuts target the same Calendar; Work Schedule remains the resource authority.

- CRM now offers Calendar after Contacts and Pipeline in workspace navigation, replacing the redundant Dashboard and Tasks header actions. A compact Dashboard agenda previews the next five native CRM events and open tasks over seven local dates, with timezone-aware dates, loading, empty and source-failure states and links into the existing Calendar.

- The Dialer's call list is searched, filtered, counted and paged by the server, so search reaches every call, not only the first 25. Views are All calls, My calls, Due now, Overdue (before today in the business's timezone), Upcoming and Callbacks, each with its count; rows show the business and title, reason, due time with Due now or Overdue, number and owner.
- Each call list entry can be rescheduled or reassigned (the same task, never a copy), skipped for this calling session without changing the task, or opened as a contact or task, by members permitted to.
- Calling modes: Preview, Auto-advance (once a call's outcome is resolved, the next eligible call in the current view is prepared, never dialed, and nothing advances during a call) and Manual. After a call, members who manage tasks can schedule a callback, which moves the contact's one open call task and marks it as a callback, or complete the call task; hanging up completes nothing.
- Dialing any number is now its own permission, Dial any phone number (`call.dial_manual`), held by unrestricted administrators and granted to other roles explicitly. Placing calls still reaches contacts at their recorded numbers and returns calls the business received; the database refuses other numbers without the new permission.

## 2026-11-15

- Call from now says which number a call will use and why. Automatic is the default and shows the number the server resolves for the member, with the reason; members with more than one number can choose among Your numbers and Shared numbers. A business can share a number with everyone who places calls, from the number's page under Numbers & assignments. The Dialer, the pop-out window and a placed call read one resolver, so a number that is offered is never refused and a released assignment or ended sharing stops working at once. A preference no longer outlives the assignment it was made from.
- The Dialer names the exact reason calling cannot start: the role, the plan, the calling account (missing, being set up, faulty or suspended), the service, or the numbers (none, none switched on for calls, none ready, none assigned or shared), with a link to Numbers & assignments only for members who may open it.
- A call shows its own contact wherever they are: the Dialer reads who a live or ended call is with from the call's record, so a contact outside the loaded call list still appears, and a number several contacts share names nobody. The call list and Contact panel show a person's business and title.
- Ringing time and talk time are shown apart during and after a call, and the call shows the business number it was placed from. After a call the Dialer says when it is waiting for the carrier to confirm the end, keeps checking for a few minutes, checks again on request or on return to the tab, and never holds the operator there. Call history durations are unchanged.

## 2026-11-14

- The Dialer's centre is now one calling workspace that follows the call. With nobody chosen it is manual dialing, with the keypad opened on request. With someone chosen from the call list it shows who they are, why they are being called, their number, the outbound line and one Call; Dial another number returns to manual entry. During a call it shows the call, and afterwards it offers the existing wrap-up once the call is recorded as completed, the call record and a way on. Start calling is removed from the call list: Call in the workspace is the one control that places a call.
- A live call keeps its own contact. The workspace and the Contact panel show who the call is with, taken from the call, not the highlighted list entry. A placed call says Ringing until the other person answers; hold and transfer wait for that, and a call answered directly in the browser offers only mute, the keypad and hanging up. Stop receiving calls is not offered during a call.
- The Dialer states the outbound line once, in Call from. Calling settings move into a More menu beside Call history. The Call task and Needs wrap-up tabs become plain sections, and Other call tasks is removed. A contact with no phone number is said so even when calling is blocked for another reason. The pop-out window uses the same form, controls and wording as the page, and is told why calling is blocked when the page already knows.

## 2026-11-13

- The Dialer's Add to list is three steps: choose contacts (several, kept across searches, with phone numbers and who is already listed), give a required reason for calling with due date, owner and note, then review the chosen contacts as they stand now and add only those still eligible. The result names anyone not added and why. Members who may add contacts can create one without leaving the dialog. Contacts' Add to also asks for the reason; no Call task is named "Call" by default any more.
- Each Dialer call list entry has Remove from list for members holding the new Remove contacts from call list permission (unrestricted administrators, roles holding every permission, receive it). It cancels the open Call task and keeps the contact, their history and any call in progress. Task permission alone no longer cancels an open Call task or changes its kind.
- A contact can have only one open Call task; simultaneous adds create one entry and report the rest. Existing extra open Call tasks for a contact are cancelled when the update is applied, keeping the one due first; each cancellation is recorded as the data migration's, with the task's creator kept beside it.
- Contact imports hold rows for review when several contacts share an email, when email matching is off for the source, or when only a phone number matches. Each held row is decided as Create, Update a listed contact or Skip before importing. Repeated imports and contacts added after review are not created twice. A row imported before from a file with another name is held too when its whole row, or its source ID with the same name or email, matches. Rows that will update a contact show each changed value, current and incoming, before importing.
- New permissions View contacts and Delete contacts. Every existing role keeps viewing contacts, as do the roles of industry templates and of setups not yet applied; only unrestricted administrators (roles holding every permission) receive Delete contacts, not roles that change business settings but were otherwise restricted. Without View contacts a role does not see Contacts, CRM Home and search leave contacts out, contact history and counts are withheld, and other workspaces show "Contact" instead of the name, while the Dialer still shows the name and number of people on the call list to anyone who places calls. Adding to the call list and reviewing imports now also need View contacts. A role may add contacts without viewing them.
- Contacts can be archived, restored and, when nothing the business must keep refers to them, deleted permanently, from the contact's More actions. Deleting also removes the contact's location links and any place nothing else uses, and clears their details from import history while keeping the source link, so a later import or sync of the same record is held for a decision instead of re-creating them. Company affiliations still require Archive. An archived contact still on the call list stays there, marked Archived. A contact that cannot be deleted says which kinds of record keep it and offers Archive. Archived contacts leave the directory (an Archived status filter finds them), pickers, the call list, audiences and counts. Every archive, restore and deletion is recorded with who did it.

## 2026-11-12

- Personal Appearance backgrounds cover the full application canvas beneath the header across workspaces and Settings, including long pages. The draft preview now shows an application frame using the same surfaces and background layer. Selected cards and tabs keep a restrained persistent state without stacked brand rings and shadows; keyboard focus remains distinct.
- Expressive uses the normal thin panel borders; the thick decorative top stripe is removed from panels, configuration editors and board columns.

- Conversations checks operating-area access before mounting its persistent list, alongside the existing checks on each conversation page. A configuration-only member no longer sees the frame around a refused page.

- Access history now pages through older changes. Renewing an invitation checks the same permission limit as creating one; managers can still revoke invitations beyond their own permissions. Role suggestions also match the business industry against published template names. Legacy field and stage settings now redirect directly to CRM configuration.

## 2026-11-11

- Settings has an Access group with Members, Invitations and Roles & permissions as three separate pages; the "Team & access" entry and its tab strip are gone. A role is now created and edited on its own page instead of a narrow drawer: permissions are grouped by area with search and Select all, sensitive permissions are marked, the page lists who holds the role, says what a save adds and removes and for how many people, protects unsaved changes and confirms a save.
- A role nobody holds can be deleted. A role that members still hold, or that an open invitation names, cannot: its members are moved to another role first.
- Changing a member's role now asks for confirmation, naming the person and both roles, instead of saving the moment a role is chosen.
- A member who manages roles can now only give permissions they hold themselves: they cannot add a permission they lack to a role, or put anyone (themselves included) on a role that holds more than they do. Before, managing roles amounted to every permission. The role page disables what cannot be given.
- Settings has an Access history page: who changed a role, a member's role or an invitation, and when.
- A new role can start from a role suggested for the business's industry, taken from the published industry templates.
- Permission names use the product's own words: "Add contacts", "Edit contacts and move them between relationship stages", "Edit work details", "Create and edit automation rules" and so on. The Customers group is Contacts.

- Every Settings page now follows the visual style chosen in Appearance. Email sending, Domains, Security & sign-in, Plan & usage, Connections, the App Library, MCP servers and Features drew their groups as ruled sections or hand-built boxes, so Minimal, Layered and Expressive changed General and Profile but not these. Their groups now sit on the same shared card, and take its corners, depth and spacing.

- Calls now run in each business's own calling account from start to finish. The browser telephone signs in with that business's own key, incoming calls are accepted from any calling account GildOps created and from no other, and the carrier's reports are checked with that account's own signing secret, which is stored when the account is created. The web application holds no carrier credential: placing a call, hold, mute, transfer and playing a recording go through the API, which first has the database confirm the person may use that business's telephone. The five Twilio calling settings on the web project and the two on the API project are no longer read for calls (the account stored in Platform is the only copy); text messaging still uses the two account settings. A business with no calling account of its own can no longer place a call through a shared one. Not yet proven on a real telephone call.

## 2026-11-10

- Conversations now lists website chat alongside SMS and email without merging their records. Website claim and unknown read states stay explicit; equal-time pages remain stable. Selected message conversations offer eligible Call links and contact/recent-call context; contact details use the shared drawer on narrow screens, and linked Support cases open on demand.

- Contacts import now selects an account and one spreadsheet inside intake, with a nonce-bound OAuth return, readiness-gated sign-in and canonical Library synchronization before mapping/review. Call-list additions from Contacts, contact records and the Dialer share due date, owner and note fields over the existing atomic task command.

- The shared Connect control shows organization accounts with their canonical app marks, readable connection health and workspace-relevant ordering. Its keyboard/touch popover refreshes stored status, offers available reconnect paths and keeps account management in Connections; OAuth reconnect opens separately during a call. Empty, unavailable and restricted states stay distinct, and the control is available on phone, tablet and desktop.

- Communications now calls its messaging destination Conversations, with independent view/channel/status controls, search, explicit loading/error recovery and compact empty states. Its Dashboard leads with operational counts instead of repeated setup summaries; Dialer shows one calling blocker, keeps contact context separate from Call task details and offers wrap-up only for outstanding recorded calls. Calling readiness awaits provider resolution, so missing platform infrastructure cannot be reported as configured. Existing routes, telephone continuity and channel permissions remain in place.

- The GildOps website has its own look: charcoal on warm ivory, gold for the main action and links, steel blue for step numbers and other small details, with a matching dark version. It applies only to GildOps' own pages; a business's published website and the application keep their neutral colours, and a colour GildOps chooses in Studio still takes precedence.
- On a phone the two actions in a page's opening section now sit side by side and wrap only when they do not fit, and the fixed "Request a consultation" bar along the bottom of the screen is gone: the header already carries that action on every width. Sections sit closer together, and the product lists, process steps and trust statements are drawn as ruled rows and columns instead of boxed cards, on GildOps' pages and on every website published from Studio.

## 2026-11-09

- The GildOps website presents its products the way a business can buy them: tools to use on their own (Dialer, Websites and forms, Online booking), AI and automation set up with you (AI receptionist, Website chat assistant, Workflow automation, Business assistant), and connected applications (Sales, Operations, Customer Service). The Products menu lists all of them in those three groups. A new Products page says what each one does, what a business needs to start and what it works with, and a new Dialer page covers what the Dialer does before, during and after a call, who it suits, what it takes to start, and how it differs from the AI receptionist. No prices are published. The homepage shows the three groups as linked lists, with a new search title and description. A forward migration publishes it only where the current homepage is still the version migrations wrote. Footer, sitemap, Pricing, How it works and the demo page now match.
- In Studio, a Services section can be laid out as cards or as a list, and each card can link to a page or an anchor on this website. Websites saved before keep their cards and look the same. The website renderer no longer links a card to a GildOps page because its title is "Sales", "Operations" or "Customer Service"; on a business's own website such a card had linked to a page that did not exist there.
- A website link may name an anchor on another of the website's pages, such as /services#repairs.
- The GildOps website no longer presents products as available when the commercial catalogue does not. Every product shows Available, In testing or Not yet available, derived from the catalogue features it depends on and checked against them by a database test. The Dialer, the AI receptionist, the website chat assistant and Customer Service are Not yet available; Websites and forms, Online booking and the business assistant are In testing. The homepage now opens with products a business can have and says "Not yet available" on the others (forward migration 20261109000004, applied only where the published homepage is still the one migrations wrote). Product pages drop claims that rest on planned features: SMS, AI-drafted replies and call summaries, and calls through Twilio on the Sales page.
- Every product asks for a consultation with that product chosen: "Ask about the Dialer" opens /demo?product=dialer. The form shows the product, says when it is not yet available, and for the Dialer asks a few optional questions: how many people call, shared or own numbers, making or taking calls, rough weekly volume, and interest in conference calls, recording or AI answering. The product and those answers reach GildOps' CRM through the same public inquiry as before, as a new "Which product are they asking about" answer on the contact's Discovery tab (forward migration 20261109000003). A refused request keeps what the visitor typed. "Request a demo" is now "Request a consultation" throughout, and the form no longer suggests creating an account.

- The Dialer's list of people to call is now the Call list. Each entry shows who to call and why. The middle tab is Details and the link is Show all. Add to list opens your contacts inside the Dialer: search, tick several people (choices stay ticked between searches) and add them all at once, with an optional reason. Anyone already on the list or without a phone number cannot be picked, and nobody is added twice. Contacts can be put on the call list from CRM too: Add to → Call list on a contact's page adds them at once; on Contacts, tick rows (or Select all) and use Add to in the selection bar, or use Add to in the header for everyone matching the current search and filters. Each bulk add first says how many will be added and who is skipped. These appear only for businesses with the Dialer, to people who may manage tasks. Across CRM, Home, the calendar, roles and plan features these records are called Tasks. "Follow-up" is no longer used as a name for the list ("No next follow-up" is now "No next action"), and changing a completed task gives a plain message.

## 2026-11-08

- GildOps' homepage leads with AI receptionists, support assistants and workflow automation, with a new search title and description. The illustrated dashboard is gone from the homepage hero and from the Sales, Operations and Customer Service pages. A forward migration publishes the new homepage as a new version only where the current one is still the version migrations wrote; a homepage published from Studio is left alone. New GildOps sites start from the new text.
- Log in, sign up, verify email and password recovery use the marketing site's header and footer, without the phone demo bar. They still open if GildOps' own homepage cannot be read.

## 2026-11-07

- Plain wording across the app. A "Words we use" list in docs/ui-system.md replaces configuration, deployment, provider, capability, module, preset, tenant and similar words; the copy check in `pnpm check` now reads every screen, public page, email and domain message (lib/ included) and fails on those words. Workspace "Configuration" is now "Settings"; resource capabilities are skills; work statuses are stages; codes such as call, message and case statuses show as plain labels.
- A refusal from the database never reaches the screen in the database's own words: a duplicate says "That already exists.", a missing permission "You don't have access to that.", and an unknown failure "Something went wrong. Try again." with the original kept in the server log.
- Schedule says "No opening hours yet" with a Set hours link when a business has none, and shades a day it is closed as "Closed". Home keeps the tiles that ignore the period (contacts, unpaid invoices) beside the other overview tiles, and calls its middle period "Last 7 days".
- Every toast has a close button, and error toasts stay until closed. The setup banner on Home and Home's "couldn't load" notice can be closed for the rest of the browser session, and come back when what they report changes.
- When the sign-in service cannot be reached, the request gateway no longer sends people to the sign-in page either; the page shows the "couldn't confirm you're signed in" screen instead.
- The stored names "GOLD Internal Admin", "GOLD Internal" and "GOLD Platform" are now "GildOps Admin", "GildOps Internal" and "GildOps Platform".
- The marketing site no longer claims what the product does not do today: pricing shows the Start, Operate, Scale and Enterprise plans and the add-ons instead of separately sold Sales, Operations and Customer Service products, and claims about keeping your existing number and inbox, automatic resource assignment, a website assistant that answers and books, and a workspace that sets itself up are removed.
- Seven messages from Support and Marketing (such as "Queue unavailable" and "Invalid campaign transition") are now plain sentences.
- Somebody who manages a business can start another from the business switcher: New business opens the same form a first-time owner fills in, then Choose a starting point, which lists their other businesses to copy from.
- Saving a business as a template asks for its category, from the industry suggestions and by default the business's own industry. A new owner who gives that industry has the template chosen for them. Staff can change the category when renaming a template.
- The usage-economics database test no longer fails now and then: it could pick, as its own made-up currency, the code it uses for "a currency with no prices".
- When the sign-in service cannot be reached (no connection, no answer, a server error), people are no longer sent to the sign-in page as if signed out: the error screen says "We couldn't confirm you're signed in. Try again in a moment." with Try again. A session the service says is gone still goes to sign in.
- A new business can start from another business its owner manages: "Choose a starting point" lists those businesses beside the templates. Choosing one copies its setup (kinds of work and their stages, steps, needs and online booking, fields, roles, opening hours, wording and menu order, who it serves, brand and customer forms) into a draft labelled with where it came from, to review and apply as usual. Customers, jobs, invoices, payments and prices are never copied. Setup offers the same choice until the business launches.
- Platform staff who look after the catalogue can save a business as a starting template from its page under Organizations. It is saved unpublished; Products lists every starting template, where staff publish, unpublish or rename them. Owners only see published ones.
- Business information asks who the business serves: people, companies or both. The three starting templates say who they serve.
- The demo records which template each business started from, and 小石川クリニック's owner also manages Grachtwerk Verhuur.

## 2026-11-06

- A new business can start from an industry template: Answering service, Rental and field service, or Appointment clinic. After creating a business the owner sees Choose a starting point, with the template matching their industry already chosen, or Start blank. The template opens on the setup review screen, where everything can be changed before Apply; nothing is set up until the owner applies it. Staff can choose a starting setup when provisioning a business, and an accepted sales proposal can carry one; either way the owner sees it on first sign-in, labelled as prepared by or agreed with GildOps, and can apply it, discard it or choose Not now. A setup can now describe several kinds of work, what each stage means, steps on each job, what each job needs, online booking, the business's own words and menu order, and forms customers can send from the portal. Applying is safe to repeat: if it stops part-way, the same setup is offered again and applying it finishes without making anything twice. The demo businesses are now built from two of these templates.
- A kind of work created in Work configuration starts with three stages, Booked, In progress and Done, instead of none. New work starts on the type's first stage.
- Platform pages now show confirmation messages after an action, such as provisioning a business or saving a provider account, and follow the signed-in person's appearance setting, as the rest of the app already did.
- Local development: `pnpm db:reset` now rebuilds the local database and then reseeds it with the demo, ending with a sign-in table (platform admin, owner and staff per demo business, and a customer portal link). The demo can be run again safely and adds nothing the second time. `staff@gold.test` now always holds every platform capability and belongs to the GildOps operating organization. The unused SQL seed entry is turned off.
- While `next dev` uses a local Supabase, the log-in page offers one button per demo account. While it uses any other Supabase, the organization header shows a HOSTED DATA badge. Neither appears in a production build.

## 2026-11-04

- Operator screens (workspaces, Settings, Setup and Platform) no longer print a sentence under a heading that restates it or describes the feature, and no longer put a small label above a card title. About 70 such lines are gone across CRM, Work, AI, Home, Finance, Support, Library, Insights, Setup, Automations, Communications, Settings and Platform. Where a sentence carried a real consequence, such as "turn receiving on only once the domain's mail records point at GildOps", it now sits beside the control it governs instead of under the heading. AI's Recent agent interactions panel is now titled Your recent agent interactions, and AI's text-only Insights panel is gone. Public pages, sign-in and tenant websites are unchanged.
- The rules for this are written down: `docs/ui-system.md` now opens with Core rules, workspace and feature screen specifications moved to `docs/surfaces/`, and `AGENTS.md` is the agent contract that `CLAUDE.md` imports. `pnpm check:ui-copy` reports any new subtitle, eyebrow or per-row info icon on an operator screen.

## 2026-11-02

- Every choice from a list now uses one styled control instead of the browser's own dropdown: a Select whose popup matches the rest of the app (theme, visual style, density, light and dark), marks the chosen option and works fully by keyboard, and which becomes searchable for long lists such as contacts, members, time zones and countries. The two industry fields now suggest values in the same style while still accepting any industry typed. Saved values, required fields, "None"/"Any"/"Unassigned" choices and filter addresses are unchanged.
- Communications and Automations dashboards now change their reporting period as soon as one is chosen, with no Apply button; Communications keeps its queue, channel, attention and search filters when the period changes.
- Keyboard focus now shows as a single outline on the control's own edge, in the page's text colour, everywhere. The previous ring sat apart from the control with a gap, and inside a personal visual style it was drawn twice. Focus stays visible in light and dark whatever a business's brand colour, and a choice made with the mouse no longer leaves the keyboard outline on a dropdown.
- Every invoice now has a branded PDF. While reviewing a new invoice, Preview document opens a draft marked DRAFT, with the business's current name, address, colour, fonts and logo; nothing is issued by previewing. Issuing an invoice records how it was presented and creates its PDF once; Download PDF in the invoice drawer and in the customer portal always serves that same file. Later changes to branding, logo, business details or catalog prices never change an issued invoice's PDF. If the PDF cannot be created, the invoice stays issued and Create PDF in the drawer tries again. The PDF states the invoice as issued; what has been paid since shows in Finance and the customer portal, not in the PDF. Invoices issued before this change get a plain PDF on request, without branding.
- An issued invoice can now be emailed to its customer from Send invoice in the invoice drawer, for someone who can issue invoices and send messages. The email comes from the business's own verified address, goes to the email on the customer's record, and carries the invoice's own PDF. Only the subject and message can be changed. Pressing Send again on the same email never sends it twice, and emailing an invoice a second time needs Send again. The drawer shows each send as queued, accepted by the email provider, delivered or not delivered, as reported, and links to the conversation in Communications where it is available. When the business cannot send email yet, Send invoice is unavailable and says what to set up in Settings → Email.
- Only the platform's server can now create an invoice's PDF or keep a copy of its logo. Previously, someone who could issue invoices could store a file of their own and have it recorded as the official invoice PDF or logo. Now the server draws the PDF from the invoice itself after checking the person may issue it, and every download is checked against the recorded file. A logo replaced shortly before an invoice is issued is left off, and the business name is shown instead of an earlier logo.
- An accepted one-off catalog proposal can now be invoiced from CRM → contact → Sales → Commercial proposals with Create invoice, for anyone whose role can issue invoices in a business with Billing in use. The invoice copies the lines and prices the customer accepted, never today's catalog; only the invoice and due dates can be chosen. Each proposal is invoiced once and whole; once invoiced, View invoice replaces the action. Proposal invoices share the business's invoice numbers, are labelled Proposal in Finance, link back to the proposal from the invoice inspector, and count in Finance totals, customer history and reports. Acceptance still invoices, charges and provisions nothing by itself, and issuing records no payment. Legacy Platform Plan proposals cannot be invoiced.
- A commercial proposal now only moves forward: a seller can mark a draft sent, and only the customer can accept or decline a sent version. A seller can no longer move a sent proposal back to draft or mark it accepted, and a proposal's terms can never be edited; a correction is a new version.

## 2026-11-01

- Finance → Invoices → New invoice can now invoice a customer directly from Catalog & Pricing items, with no Work item. The person chooses a customer, items and whole quantities; prices are copied from the catalog when the invoice is issued and never come from the browser. Direct invoices share the business's one invoice number sequence, appear in invoice and payment lists, customer history, the Dashboard and revenue reports, and open in Finance's invoice inspector, which now shows each invoice's source. Payments are recorded against an invoice of either source. Invoicing priced Work is unchanged.
- Invoices, invoice lines and payments are now written only by the issuing and payment functions; signed-in members can no longer insert rows into them directly. Two invoices issued at the same moment now take consecutive numbers instead of one being refused.
- CRM → contact → Sales → Commercial proposals is now available to any business whose Catalog & Pricing is in use, not only GildOps. A new version is built from the business's own catalog items and whole quantities; the database copies each item's name, unit and price, and the total, when the version is built, so a later catalog change never reprices a proposal the customer holds. Accepting a version records agreement only: no invoice, charge, business or Plan is created. Platform Plan proposals made before this change still read, send and are answered as before, and only they can be used to create a business in GildOps.
- Commercial proposals are now written only by `build_catalog_proposal`; signed-in members can no longer insert proposal rows or add-ons directly, and so can no longer set a proposal's price. New Platform Plan proposals can no longer be built.

## 2026-10-31

- A business can no longer set, replace or claim the processor customer that GildOps' subscription billing uses to recognise it. A billing manager can only reserve one; the customer is created by GildOps' API with GildOps' own key and recorded there by a machine role no person can use. A finalized customer belongs to one business per provider environment, and subscription events are matched only to finalized customers in the environment the signed event came from. Ambiguous matches are refused rather than guessed.

- Settings → Features now lists only features a business can use, with their setup and on/off actions. Planned or partly built features are no longer listed, labelled Included or offered as upgrades, and the server refuses to switch them on or off. What the plan does not include is one link to Plan & usage. Platform's organization commercial screen reads the same classification, so a partly built feature is shown there as Partial rather than Planned.

## 2026-10-29

- Setup now observes missing Work starting stages and optional CRM relationship stages, links to the authorized canonical editor and retains a return to the selected setup step. Zero-stage Work types open Workflow by default; name and scheduling saves remain independent. New quote distinguishes missing catalog, missing Work, unmatched search and permission restrictions, and explicitly created Work continues to its Financials. Schedule drops its duplicate timezone/hours header link, CRM stages use a compact collection with a consistent Add stage action, and compact focused dialogs share one width. Platform connector registration readiness is labelled Ready to connect rather than operational delivery.

- Financial reports now includes unsaved Economics & pricing planning: estimate delivery costs, calculate a target-margin selling suggestion and compare up to three scenarios beside current catalog prices. Unknown costs, documented zero assumptions, forecast profit and recorded finances remain distinct. The planner respects Finance report permissions and availability and changes no catalog, Work, invoice or payment records.

## 2026-10-28

- Organization Home now uses shared dashboard, collection and chart components for one cross-workspace overview. Work exceptions use W3's complete read model, Today/Upcoming include distinct local dates, and records are not repeated across attention, personal priorities and obligations. Attention and reporting controls keep separate URL state; source failures and refused browser-local Customize saves remain explicit.

- Dispatch now has one filterable Work queue and selected inspector, shared collection controls, focused assignment and scheduling dialogs, and optional Map or compact resource availability context. Schedule remains the full calendar. Dashboard and Dispatch share the seven local dates after the selected day for Upcoming; staffing gaps are distinguished from availability conflicts.

## 2026-10-27

- The Work Dashboard is easier to read. The header no longer prints the date and time zone; one date field changes the day straight away. Four figures lead the page (scheduled on that day, unassigned, unscheduled and requirements met), followed by Needs attention beside the day's schedule, a chart of scheduled work over seven days beside dispatch capacity, then upcoming work and recent activity. The separate Work status and Insights panels, which repeated the same numbers, are gone.
- Needs attention shows only categories that have something in them, and each opens Dispatch with the matching filter. Upcoming now starts the day after the chosen day, so a job is never listed twice.
- A business with no work yet sees one short step on its Work Dashboard (set up work types, add a starting stage, or create the first work) instead of a page of zeros. Work that is never scheduled is never asked for a date, a resource or a schedule.
- Work items uses the same toolbar as Contacts and Finance: work type, search, filters, sort and a List or Board choice. Dispatch is now a button next to New work instead of a third tab. Changing the work type clears a status filter that belonged to the old type, filters show as removable chips with Reset, and page numbers show the total number of pages.
- On Work items, each title opens the work, so the extra Open links are gone; Schedule or Assign appears only on work that still needs it. Phones and tablets show cards with only the details a job has, and the board scrolls on its own without moving the page.
- Each Work record section now has its own address, so Overview, Execution, Financials, Documents and Activity survive a reload, work with Back and Forward, and can be shared. Old links that opened Financials still do.
- The Work record's header now shows the type, stage and time, with an Edit details button. Overview shows only who the work is for, who is on it, where and on what, plus the business's own fields; empty details are left out, and support cases moved below them.
- Execution starts with the next step: the stage moves allowed from here, then the schedule and who is on it. Adding a step and recording time open only when asked.
- On a job's Financials, adding a priced line, issuing the invoice and recording a payment now open the same dialogs Finance uses. Costs are typed as money instead of in cents. A margin appears only once costs are recorded, rather than showing the whole price as profit.
- Edit details and New work type now open as centred dialogs that ask before discarding changes and keep what was typed when a save is refused. Creating a type still creates nothing else and goes straight to setting up its stages.
- Work type setup lists stages in order with where new work starts, shows allowed moves in that order, and explains that Booking controls online requests, not when work can happen.
- People who cannot change a job no longer see a line saying their role cannot; they just don't see the button.

## 2026-10-26

- Finance no longer has a Configuration row, Configure button or Payments & currency page. The trading currency and card payment settings now live in one place, Settings → General, in a Getting paid section; Catalog & Pricing links there. Old links, including ones to Getting paid, land on General.
- Finance no longer links to Commercial administration. GildOps staff reach it from Administration, as before.
- A business that has not recorded anything yet now sees its normal Finance Dashboard with a short Getting started panel that offers the next step (Set up pricing, then Price Work), instead of a separate start page. Customize dashboard stays available.
- Pricing wording now says what it does: Set up pricing, Add price item and Price item, instead of Add services. Adding a price item never creates a kind of work or a Work item.
- Settings → General now holds only the business profile: identity, address, contact and a new Regional settings section. The time zone and trading currency always show there, even before a country is chosen; a stored currency is never replaced by a suggestion.
- Getting paid moved from General to its own Settings page, Customer payments, and business words and page labels moved to Words & navigation. Old links to Getting paid, Finance's old configuration pages and the old Commerce page land on Customer payments.
- New work can now add a missing starting stage in place: someone who can configure Work types names the stage, adds it, and goes straight on creating the work with the same type chosen. Others see what is missing and can pick a type that is ready. The page is now a compact form.
- Work no longer has a Configuration row in the sidebar. Work types and scheduling hours open from Work items and Schedule, which stay highlighted while they are edited; old Work configuration links still work.
- Before anything is recorded, the Finance Dashboard shows one setup action in Getting started, with no competing button in the header, and one line instead of four separate empty messages. Add price item now always sits beside the price book heading.
- The Ambient 3D background is softer and fades out before the header buttons.
- Work's breadcrumbs now use the business's own name for Work items and Schedule (for example "Jobs" instead of "Work Items"), and Work's editors sit under the page they configure instead of a Configuration level.

## 2026-10-25

- A pipeline with no stages and no opportunities now shows a short setup message with a Configure stages button for people who can configure stages, instead of an empty board. The Unstaged column appears only when it holds opportunities or no stages exist.
- On tablets, the Contacts list keeps Search and Filters in view and moves sort and display into a View menu; the table switches to rows on narrower screens instead of cutting off columns. On phones, quick views scroll sideways and each row shows only the details it has.
- The Needs review view says what each contact is missing (person or company, lifecycle, or both), with a Classify link that opens the contact's edit dialog at the right section.
- Businesses can now set a palette instead of one colour: a primary, plus an optional secondary and highlight, with four starting palettes (Monochrome, Neutral with one accent, Complementary, Three colours). Every colour is adjusted where needed so text and selection marks stay readable in light and dark themes. Existing single-colour brands look exactly as before.
- Visual styles now look clearly different: Minimal is flatter with lighter borders, Layered adds a faint brand tint to selected items, and Expressive adds a brand edge to panels and the selected tab.
- Personal Appearance has a new Background choice: None (the default), Ambient gradient, Fine grid or Ambient 3D. It decorates dashboard introductions only. Ambient 3D falls back to the gradient on phones, on devices without 3D graphics and when it fails to start, and holds still when reduced motion is on.
- Finance has a clearer Dashboard: a financial overview (payments received this month, outstanding, overdue and quoted but not invoiced, each currency on its own line), a Needs attention list that shows only what needs action (overdue, due in the next seven days, ready to invoice, and card payments only when they are switched on but not connected), recent financial activity, and collections for people who can see reports. A business that has not priced anything yet sees a short getting-started path instead of empty figures.
- The price book is now its own Finance page, Catalog & Pricing, next to Quotes, Invoices, Payments and Financial reports. The trading currency and payment collection settings moved to Finance Configuration, now called Payments & currency. Old links still work.
- New quote, New invoice and Record payment open focused dialogs instead of a side panel. A quote adds a priced line to a Work item and previews the new total. An invoice is reviewed and then confirmed in a separate step before it is issued. Recording a payment shows what is owed; a correction or refund is chosen explicitly, shown in red and confirmed before it is added, and earlier payments are never changed.
- The Finance Dashboard now has real charts: payments received over the month (corrections show below zero), receivables by how far past due, invoiced amounts beside recorded costs for the top customers, and invoices by status. Each chart shows one currency at a time, can be switched to bars or a table where that stays truthful, and can be read with the keyboard.
- Customize dashboard lets each person arrange their own Finance Dashboard: move widgets, make them wider or narrower by dragging or with buttons, choose how a chart is shown, and hide secondary widgets. The layout is saved per person and per business, and Reset brings back the standard layout. Nobody sees a chart they are not allowed to read.
- The Finance Dashboard header now fits on one row at every screen size: below wide desktop, New quote, Record payment and Payments & currency are in a More menu, and on phones Customize dashboard is there too. Panels in the same row now line up, a one-day trend shows its amount, and an unknown cost is labelled Unknown in charts.
- On the Invoices list, Preview opens a side panel with the invoice's dates, amounts, lines and payment history, a link to the full record, and the usual Record payment dialog. Closing it returns to the same filtered list.
- Quotes, Invoices and Payments lists have quick views (for example Overdue, Due soon or Corrections), a Filters panel with removable filters, sorting and page numbers, all kept in the address. Overdue and settled invoices are marked with a word and an icon as well as colour, and payment entries say whether they were recorded by hand.

## 2026-10-24

- CRM contact records now open with who the contact is (type, company, lifecycle, temperature and stage as labelled chips, plus how to reach them) and group their pages into seven sections: Overview, Sales, Tasks, Activity, Related, Documents and Portal. Old links to a record's tabs still land in the right place. Editing a contact, creating or editing an opportunity, and editing opportunity stages now happen in focused dialogs. Contacts that still need classifying offer a Classify contact button.
- New contacts are no longer assumed to be Leads. A contact created by hand keeps the lifecycle you choose, or none. Imports can set a lifecycle for new rows only; a lifecycle column still wins, and existing contacts are never downgraded by an import default.
- Relationship stages are managed directly on their page: add, rename, move up or down, and remove a stage only when no contact uses it. Both pipeline boards have clearer columns and cards, scroll within the board, and can be reached by keyboard.
- The Contacts list leads with each contact's identity, has quick views (All, People, Companies, Needs review), keeps less common filters in a Filters panel with removable chips, and groups people under their company without repeating anyone.
- The organization header no longer shows a Calendar button; the CRM calendar opens from the CRM Dashboard and Tasks. Appearance settings now visibly change CRM lists, tables, boards and dialogs, and the preview shows them.
- CRM has one Add contacts button on the Dashboard, the Contacts list and their empty states. It opens a dialog with three choices: create a person or company, import records, or use a connected spreadsheet. Choices a person's role can't complete explain why instead of failing later. Creating a contact now happens in a centered dialog: choose Person or Company, fill in the essentials, and save, or add lifecycle and the business's own fields first. A new company can be created on the spot without leaving the person you are adding. Importing is a guided series of steps in Library: choose a source, map columns, review what will change, confirm, and see the results.

## 2026-10-23

- The CRM Dashboard puts relationships first. It opens with contact counts (people, companies, unspecified), contacts added in the last 30 days and the lifecycle mix. Next comes the main list: the contacts most recently dealt with, ordered by calls, completed tasks, lifecycle changes and opportunity progress, never by edits to contact details, with an optional Group by company view. Needs attention lists overdue tasks and tasks due later today separately, and becomes one short line when nothing needs doing. Opportunities & Pipeline appears only when the business uses opportunities, or as brief setup guidance for people who can set up stages. New businesses see the same layout instead of a separate setup page.

## 2026-10-22

- CRM stabilization adds disposable browser acceptance for contact identity, affiliations, reviewed imports and preserved history. Fixture teardown now finds restrictive children behind cascading relationships without disabling database enforcement; browser assertions follow the accepted Dashboard and Contacts labels. Database-test isolation supports a separate mail catcher and consistently targets the test database for Portal expiry probes. The credential boundary scan remains unchanged; privileged fake-email fixture setup lives in test support.

- Workspace navigation now offers an explicit Gauge Dashboard at each existing landing route, with a plain contextual heading. CRM uses Contacts and the opportunity Pipeline while preserving relationship-stage and Follow-up routes.
- Contacts support independent lifecycle and temperature, preserving existing unclassified records and canonical identities. Library intake shares source selection, CSV reuse, classification mapping, duplicate review and reports; saved worksheet synchronization opens reviewed updates and protects local edits and contacts removed from a source. Automatic CRM scheduling is not enabled.
- CRM now has one contact identity for people and companies. Existing records keep their IDs and every link to opportunities, finance, communications, work, documents, portal access and imports, and stay Unspecified until someone classifies them. New contacts must be a Person or a Company, and people can be affiliated with companies, with history kept. CRM lives at `/crm`, `/crm/contacts`, `/crm/pipeline` and `/crm/opportunities/{id}`; old `/sales`, `/customers`, `/opportunities` and `/follow-ups` links redirect for a limited period. Follow-ups are CRM tasks attached to their contact or opportunity.

## 2026-10-21

- Correct operational panel composition: shared inset gutters, explicit edge-to-edge tables/lists, compact Work Home metrics without duplicate navigation, consistent small Work toolbar controls and sidebar workspace glyphs aligned with child rows.
- Move New work to one permission-checked creation page shared by Work Home, Work Items and Schedule, retaining type deep links, setup prerequisites, domain validation, draft protection and return to Work Items.

## 2026-10-21

- Settings → Features is now a searchable catalogue: usable features are listed by product with their actions, while features outside the plan and planned features are folded beneath each product with one explanation (planned features no longer suggest they can be bought). A setup warning shared by several features is shown once. The page is about 56% shorter for a fully entitled business and 86% shorter for one with a small plan.
- CRM Home lists today's follow-ups once, in Today, and Needs attention shows only exceptions. The pipeline shows its stages without repeating the opportunities list, the month picker sits beside the forecast and win rate it controls, and recent activity opens from an Activity button. A new business sees one getting-started panel. Marketing Home drops the cards that repeated the sidebar, lists draft campaigns once, and says once when there is nothing yet; Support Home drops its grid of links to Cases, Queues, Service levels and Reports, which the sidebar already shows.
- Several small tasks no longer open a full-height side panel. Confirming a Marketing campaign status change is now a short dialog ("Activate campaign?"). Team's Add member is a focused dialog that still offers invite by email or adding an existing account, and still says truthfully whether the invitation email went, with the link to share yourself when it did not. Home's Customize opens a small popover beside the button. A Studio form's sharing options (links, website, portal, embed and where it is used) are now a Sharing section on the form's own page instead of a Distribute panel. Price items are added and edited directly in their row of the price book; a refused save keeps what was typed. Closing either dialog returns focus to the button that opened it.
- Configure menus now list pages owned by Organization Settings (Studio's Branding, Public profile and Domains; Communications' Email sending) under an "Organization settings" heading. Support's Configure panel shows its queue and service-level details separated by dots instead of question marks.
- No workspace has a Configuration landing page any more: each was only a list of links the sidebar already showed. Communications, Work, Studio and AI Homes now offer a Configure menu that goes straight to each page; Finance offers one direct Services & pricing link, because its two entries opened the same page. In the sidebar, a workspace's Configuration is a direct link when there is one page and a heading that opens and closes its pages when there are several. Old addresses such as `comms/configuration` take people to the first page they may open, or show not-found. Communications no longer lists "Recording & compliance (information)", which only jumped to a section of Calling & routing; Marketing and Automations no longer carry a Configure setting that could never show anything; and the Dialer's Configure offers only calling pages.
- CRM configuration is easier to reach. CRM Home's Configure button opens a menu of Relationship stages, Opportunity stages and Customer fields (only the ones a member may change), instead of a page listing the same three links. In the sidebar, CRM's Configuration heading now opens and closes its pages rather than going to that list; the old address takes people straight to Relationship stages, or the first page they may open. Breadcrumbs show Configuration as plain text. The Customers page no longer has a Configure panel that repeated two of those links, and the Relationship pipeline links directly to Relationship stages. Other workspaces are unchanged.
- On tablets (768–1279px) the sidebar now starts as the icon rail, giving pages about 230px more width (663px instead of 431px at 768px). The toggle opens the full navigation over the page, without squeezing it, with a Close navigation button; Escape, clicking outside or choosing a page also closes it. Phones keep the menu sheet. On desktop, collapsing or expanding the sidebar is now remembered across reloads (it was saved but never read), and a reload no longer briefly shows the wrong layout.
- The New customer, opportunity and follow-up panels now work like Customer fields: Add customer / Save opportunity / Save follow-up and Cancel stay in a fixed footer, closing with unsaved changes asks first, and an unchanged panel closes at once. A refused follow-up no longer clears its title, due time, owner and notes, and a refused new customer keeps what was typed; focus moves to the reason. Saving an opportunity still opens it, and a completed follow-up, or one a member may not manage, still shows no save action.

## 2026-10-20

- Customer fields' New field and Edit panels keep Add field / Save changes and Cancel in a fixed footer. Closing a panel with unsaved changes, by the close button, Escape or Cancel, now asks before discarding them; an unchanged panel closes at once. A refused save, such as a key that already exists, now keeps what was typed and moves focus to the reason, and Escape keeps working afterwards. The edit panel shows Label, Position, Required and Choices as labelled fields. Other panels are unchanged until they adopt the same behaviour.
- Work Home's Manage Work list now comes from the Work workspace's navigation. It uses the same labels as the sidebar, including a business's own names, and offers only pages the member may open. Scheduling & hours no longer appears for a business that schedules no work, where that page was refused.
- A business's automation emails, including booking confirmations, are now sent from its own verified default sender address instead of one installation-wide address. A business with no ready sender gets a failed automation run that says what to set up, and the booking or change still stands. Each automation delivery is claimed once and retried under the same delivery id, so two runs can no longer both send it. Inbox email re-checks its sender when it sends and no longer falls back to the installation's own key. Service notifications use the business default when a customer has no sender of their own. A business with exactly one ready address whose provider account is recorded was given it as its default.
- Email sending now has one place: Settings → Email sending shows whether the business can send and what to do next, its sending domains, its sender addresses and which one is the default. Communications keeps Inbox email, for which addresses receive into the Inbox, and links to Email sending. A domain is sent from only through the provider account recorded as holding it; domain setup now records that account, and a domain with none recorded must be checked again before it can send.
- Team invitations now say what happened to the email. "Invitation emailed" means GildOps' mail service accepted it; when it was not emailed the reason is shown, and the link is offered to share instead. Pending invitations show "Accepted for delivery", "Delivered", or "Failed" with its reason, rather than "Sending" or a bare "Not sent".
- Automation emails record what the provider later reports (delivered, delayed, bounced), send the same From on every retry, and are marked uncertain rather than resent once the provider's one-day duplicate protection has passed.
- Invitations now explain themselves end to end. The email names the business, the role, the address it is for and when it expires, and says a separate verification code follows for a new account. The link opens a page showing the same, carries the invitation through log in, sign-up and email verification (with the invited address filled in), and offers a signed-in wrong account a way to switch instead of an Accept button that would fail. A dead link says only that it can no longer be used.
- Email sending settings add where replies go (only the business's own addresses on verified domains), a test email to the manager's own address, and which addresses receive into the Inbox. Platform → Providers now reports GildOps' invitation email readiness as the API judges it, rather than from the web project's settings.
- Automation emails that may or may not have gone are shown as Uncertain instead of Failed, and a provider report about one settles it without sending it again. Received mail is read only through the account recorded for its domain. A pending invitation now shows the provider's report even when the provider's clock is behind GildOps'.
- The API now tolerates up to 30 seconds of clock difference with the sign-in service, so a request made right after signing in is no longer refused.

## 2026-10-19

- Workspace navigation has one approved contract (ADR-046, superseding ADR-006 and ADR-045's flat sidebar); product, architecture and UI documents now each own one part of it. A new `contract` CI job lists changes to protected contract paths (`.github/CODEOWNERS`) and requires a `Contract-Change:` rationale for them and a `Coverage-Change:` rationale for removed, skipped or newly mocked tests. It blocks merges only where branch protection requires it.

- North American phone numbers now display as `(416)555-0176` across Customers, Communications, public contact details and phone fields at rest. Editing, dialing, messaging and telephone links retain the original number.

- Marketing's Campaigns, Audiences, Leads and Performance, and AI's Agent activity and Evaluations, are now sidebar destinations. Workspace pages show their destinations in the header action row, drawn from the same navigation as the sidebar, instead of separate tab strips beneath the header. A read-only member is no longer shown links to AI configuration or Studio pages they cannot open. Header shortcuts yield to actions when the actual canvas cannot fit both, including long labels and docked panels; Finance collections keep one heading without repeating their global-header title.
- Dialer now groups Standard/Focus, panel visibility and calling actions in one toolbar. The console responds to available canvas width, keeps number entry bounded and places summary metrics under Call history. Shared collection headers publish one visible identity, popup draft return preserves caller choice and correct customer attribution, and the live-call timer hydrates consistently.
- Support's Cases, Queues, Service levels and Reports are now destinations in the workspace's sidebar beside Overview, and the duplicate tab strip and Views menu are gone. Configure opens a side panel with queues and service levels instead of a configuration landing page; existing configuration addresses still open directly. Service levels is an operating view for everyone with Support read access, and editing stays with Support configuration permission.

## 2026-10-18

- Restored workspace-level sidebar selection and contextual workspace destinations. Business vocabulary and page ordering now decorate the canonical navigation projection instead of flattening every workspace page into Home.
- Business words and navigation settings now group pages under their workspace, and moving a page only reorders it within that workspace.

- Simplified organization Home around attention, priorities, a tabbed Schedule and Business performance. Moved setup/workspace updates to shell notifications, unified create actions with Cmd/Ctrl+K, corrected configuration ownership and duplicate health messages, and reduced explanatory copy.

## [Unreleased]

### Business foundations ? 2026-10-17

- Signed inbound calls now execute the canonical routing resolver, including browser membership ringing, bounded fallback and business-authored end messages. Browser receiving is explicit in the persistent Dialer. Retries preserve call identity and round-robin choice while rechecking live human authority.
- Setup and General Settings share a versioned, organization-owned vocabulary/navigation profile. Authored headings, forms and breadcrumbs use the vocabulary resolver; the authorized business sidebar stays flat across destinations. Calendar defaults to This business and retains internal event provenance.
- Platform pages now live at `/platform` in their own guarded shared shell. Existing operating Membership and exact platform permissions remain enforced; former organization Platform URLs render the organization not-found page.
- Added a published-deployment voice receptionist adapter, business duration/budget controls, central voice-runtime assignment, signed session callbacks, atomic usage metering and restricted human fallback transfer. Unknown usage remains reserved; uncertain transfer effects do not retry automatically. Local implementation is separate from hosted or real-provider acceptance.
- Replaced the agent contract with the accepted short draft and corrected Calendar authorization/navigation regression tests.

- Customer discovery and GildOps subscription proposals now appear only for platform-authorized viewers in the configured operating organization. Communications has a Dialer at the existing `/calls` address, with real open call follow-ups, customer context, retained call history and a top-bar phone entry to the existing pop-out. Calling still requires current permission, entitlement and provider readiness; live-provider acceptance remains separate.

- Customer notification delivery is safer under failure: an expired worker lease can no longer complete a send, and a late provider answer settles the job instead of a resend; a signed delivery or bounce callback that arrives before acceptance is held privately and applied once acceptance is recorded; retries keep the provider account pinned at first claim, and a delivery that may already have been sent is shown as "Delivery uncertain" rather than failed when its account changes or its retry window ends; the scheduled worker now works to a bounded time budget. Not yet exercised against a hosted environment or the real provider.

- Platform Administration now opens inside GildOps' own organization instead of switching to a separate "GildOps Platform" identity: the context switcher keeps showing GildOps and lists organizations only. Staff with a platform permission get one private Administration row after the workspaces (Organizations, Product Registry, Integration Registry, Infrastructure, Reliability and Commercial administration, each filtered by its own permission), plus staff-only links from Finance to Commercial administration and from AI to AI Runtime. Routes and server guards are unchanged.

- GildOps' operating organization is now explicit platform configuration (`platform_settings.operating_organization_id`) instead of whichever organization holds the `gold_internal` Plan. Changing GildOps' Plan no longer changes which organization is GildOps, and giving the internal Plan to another organization no longer makes it GildOps. The migration backfills the one current internal-Plan holder and stops if there is more than one. Platform routes still require that organization, actual Membership and the live platform capability. The bootstrap designates the organization once and refuses any other; the `gold_internal` Plan remains as a non-billable entitlement.

- Customer service reviews now pin approved disclosure revisions, record attributable Portal approvals or change requests, and preserve final decisions. Change requests create canonical Support Cases; replacement/withdrawn material blocks stale responses. Approval is an operational acknowledgement with no signature, deployment or tenant-access authority.

- CRM service engagements now support private customer-update drafts, explicit approval/publication and withdrawal with immutable history. An opt-in Portal Services module and Managed Services template show only each customer's approved summaries; ended tenant relationships suspend deliverable presentations without changing tenant records or service invoices.

- Studio Portal now supports typed pages/navigation/module configuration, templates, shared branded previews, saved draft review, immutable publication/history/restore and entitlement-aware customer delivery. Published exposure guards Form/payment commands; managed and verified custom origins bind exchanges/pages/actions to PortalContext while preserving legacy links and separate session cookies. Services use the independent CRM disclosure approval boundary; typed Portal deliverables retain independent tenant authority.

- CRM Customer detail now manages durable Client/Tenant relationships and service engagements, with atomic proposal-handoff linkage, verified existing-tenant association, preserved lifecycle history, typed Website/Form/AI deployment/Automation deliverables and canonical Work references. Artifact selectors require independent tenant access; linking grants no Membership or implicit operational authority.

### Changed

- Appearance settings choose a visual style from one compact, keyboard-operable set of choices, and the single Preview is the only sample. The Preview no longer picks up the saved style's shadows and motion when a draft returns to Platform default with an override.
- Added persistent Help & Support, Settings, and independently authorized Platform controls; Account now owns identity and Sign out.
- Consolidated workspace configuration behind one contextual entry with responsive page sections. Communications, CRM, and Finance retain compatibility redirects; Work, Support, AI, and Studio retain their canonical domain ownership.
- Communications configuration reports channel-specific readiness blockers without treating provider configuration as proof of delivery.
- Work configuration separates choosing a work type, creating one, and editing one. Types list beside the selected type's tabs when there is room and drill in one level at a time when there is not; New type opens a focused drawer that asks only for a name and whether the work is scheduled, then lands on the new type's Workflow tab. Deep links (`?type=`, `?tab=`, `?new=1`) and the Work Configure rail keep working; the earlier `?tab=types` now opens General.

- Workspace navigation now enters a contextual sidebar with Overview, eligible operating destinations and Back to Workspaces, preserving canonical URLs and the persistent Organization shell.

### Imported application library and resource synchronization — 2026-10-11

- Connections now shows searchable, filtered application metadata from 36 imported open-source connector packages, with 64 reviewed reads and explicit deployment/authentication blockers. No integration-service account is required.
- API-key verification, Vault storage, single-use read jobs and existing agent/automation grants share the canonical connection and execution authorities.
- Selected Google/Microsoft folders, calendars and worksheets support persistent reconciliation, cursor recovery, synchronization controls and record previews. Completed worksheet snapshots feed the existing customer mapping/import flow; Library Sources uses the canonical resource list.
- Live vendor acceptance remains unverified without configured deployment secrets and authorized test accounts. Custom authentication, subscribed triggers, financial writes, calendar write-back, file-byte import and worksheet export remain unavailable.

### Connected tools: the asker's rights, approvals that finish, automations — 2026-10-11

- A native connected-app read now needs two things: the agent's grant and the asking member's own permission for that kind of data, so the agent cannot read more than its asker could. Approving a waiting request checks everything again at that moment, including the agent's reading limit and the requester's permission.
- A request a person approves later now reaches the conversation that asked: the agent receives the result (or the fact it was declined) at the start of its next turn, once, and nothing is kept afterwards.
- A rule can now "use a connected tool". It reads from a connected app under its own grant, through the same checks an agent meets; a refusal is recorded and not repeated, and only an unreachable app is retried. The rule records that the read worked; nothing yet uses what it read.
- The execution record's upkeep runs on the automation schedule, and the public plans list is read in pages so a large list can no longer hide plans.
- Still open: MCP tools are not offered to automations, MCP servers use a bearer token only, and an approved result arrives on the next turn rather than resuming the one that asked.

### Settings as one sidebar, a real business profile, and Help — 2026-10-10

- Settings no longer has a landing page or an Organization directory. Entering it swaps the sidebar for Back to app, a search box and three groups: Personal (Profile, Security & sign-in), Organization (General, Branding, Domains, Features) and Administration (Team & access, Connections, Plan & usage). Configuration a workspace owns, such as working hours, prices, stages and call routing, is configured in that workspace and found through Settings search. Old Settings addresses still work.
- Organization → General is now the business profile: name, optional legal name, industry, a structured primary address, general contact details, and the time zone and currency the location implies. The address is private to members and is never copied to the public profile. Setup shows the same form.
- Founding a business asks for its location and suggests the time zone and currency from it, for the founder to confirm or change. The location is stored in the same transaction as the business. A later change of location proposes new defaults and never applies them silently.
- The account menu now offers Settings, Help & documentation, Contact GildOps Support and Sign out. Help is a small searchable set of guides. Contact GildOps Support records a request from the operator to GildOps; it is not a Support case and gives GildOps no access to the business.
- Page titles are no longer printed twice (once in the top bar, once as a heading) on Settings and Help pages, and the last control on a long page now scrolls clear of the bottom edge.
- Known limits: suggestions come from a country and region table, not a geocoder, and cover Canada, the United States and Australia by region and about thirty other countries by country; there is no staff screen for reading support requests yet; Help and Contact appear only inside a business; a business accepted through Sales is not yet prefilled; existing businesses show an incomplete profile until it is filled in.

### Connected tools can be governed and used — 2026-10-10

- A business can add an MCP server (Settings → Connections → MCP servers), see the tools it offers, review and enable each one, and give the operator agent access to a tool. An MCP tool always waits for a person's approval, and a tool the server later changes comes back unreviewed and off.
- The eight connected apps now offer read operations (calendar events, files, contacts, deals, channels, zones and so on) that an administrator can give the operator agent one at a time, optionally limited to one item. Nothing is available until it is given; none of them changes anything in the app.
- Every use is recorded as who asked, which tool, the decision and the outcome. What was asked and what came back are not kept, and withdrawing access stops the next use immediately.
- Custom MCP addresses stay off on a deployment until it declares network egress controls (`GILDOPS_MCP_CUSTOM_ENDPOINTS`).
- Known limits: MCP servers use a bearer token only (no OAuth); automations hold grants in the database but no automation action can run a tool yet; an approved request runs when approved and is not returned to the conversation that asked; the retention job is not scheduled.

### Configuration and readiness convergence — 2026-10-10

- Each workspace's Configure control now reads its destinations from the configuration registry with the same entitlement and permission gate as Settings: one named link or a menu, never a button that opens an unrelated collection, and nothing for a member who may not configure. Communications, Support, Work, Finance, Automations, AI, Marketing and Studio offer their real configuration doors; CRM keeps its rail.
- Readiness has one vocabulary that keeps configuration, verification, provider state and the viewer's access apart. Setup progress separates required items from areas finished, and states that the latter includes optional ones. The Communications inbox is no longer "Available" merely because the member may open it, and an unpublished website is no longer "Setup needed".
- Launch blockers remain the database's authority; no schema change. Provider-health and fixture tests that depend on a clean local database are recorded in the completion report.

### Workspace visual convergence — 2026-10-09

- All nine workspaces and Home share one set of operational components for panels, metrics, status, empty states, view navigation, page headers and the Configure entry. Local panel, badge and tab implementations are removed, so an organization's brand and dark mode now reach every hub.
- Operator UI no longer contains hard-coded palette colours; interaction colour follows the organization accent and status colour is limited to platform-owned facts. Empty regions distinguish empty, not configured, unavailable and restricted. Studio lists a missing logo or introduction as a suggestion, not an exception.
- Verification baseline repaired: stale architecture contracts updated and genuine route-guard, layering and drawer defects fixed. Eight browser journeys and five database files that fail independently of this work are recorded in the completion report.

### Branding editor and theme foundation — 2026-10-09

- Branding is now a visual identity editor (logo, one brand colour with presets, typography with samples) beside a live preview that renders the shared controls in light, dark, workspace and customer views, at desktop and phone widths. Public profile and the public booking address moved to their own Settings destinations: Public profile and Domains.
- Shared links now use the brand's readable link colour, a chosen body font applies to inherited text, a font choice applies without an accent, and the dark-mode focus ring is visible. Brand roles never override error, warning or success colours.
- No schema change. Workspace-local hard-coded blue remains for the workspace convergence work; separate dark-background logos and concurrent-edit detection are not yet supported.

### Global Home operational dashboard — 2026-10-09

- Replace the starting Home with authorized projections across nine workspaces, exact exception counts, assigned priorities, local-day operations, period performance, activity and readiness.
- Keep creation and resolution in owning workflows, preserve the global Agent rail, and exclude private conversation content from Home. Separate stored currencies and expose unavailable sources honestly.
- Add guarded Studio metadata and canonical financial-total RPCs. Migrations are verified locally; hosted application and live provider verification remain release steps.

### Tenant AI agent operations ? 2026-10-08

- Replace the tenant AI starting page with agent collections, a draft/version workbench, deployment configuration, published website knowledge, governed tools, personal evaluations and real activity/allowance reporting.
- Connect published Operator Copilot configuration to the existing global Agent rail and shared runtime. Add contextual supervised drafting in Communications and summaries in Support.
- Add website conversation continuity and a Communications claim/reply/resolve workflow; restrict generated reply writes to the machine role and stop automated replies on handoff.
- Keep unsupported SMS/email/Support autonomous runtimes, Voice and Customer Portal explicitly unavailable; configuration never implies a verified channel integration.

### 2026-10-08

- Implemented the Support operating workspace: persistent Cases, queue ownership, priority, escalation, internal notes, resolution and explicit reopening, elapsed service levels, exact reports and private attributed history. Added shared contextual Case creation from CRM, Inbox, Calls and Work, six scoped capabilities, tenant-bound relationships and responsive Home/list/board/workbench/detail/configuration/report surfaces.

### Marketing operating workspace — 2026-10-08

- Added tenant-scoped campaigns, saved dynamic audiences, attributed acquisition inquiries and explicit canonical CRM handoff, with narrow Marketing capabilities and RLS.
- Replaced the Marketing placeholder with operational Home, Campaigns, Campaign detail, Audiences, Leads review and Performance routes.
- Connected tracked published Studio Form links to transactional, idempotent inquiry capture; retained revision/source history and existing untracked submissions.
- Added database journey and negative authorization coverage. Promotional broadcast delivery remains unavailable.

### Studio and shared page drawers — 2026-10-08

- Replace the sparse Studio Home with a contained website preview, factual website/form/response summaries, content and submission previews, publishing attention, creation shortcuts and public-surface configuration links. Preserve flat workspace navigation and canonical ownership.
- Unify contextual drawers around shared padded bodies, fixed headers/footers, body-only scrolling, Escape dismissal and focus return; remove repeated outer gutters from existing feature drawers. Add an isolated responsive website-template preview with mobile/tablet/desktop controls.
- Share responsive Website/Form editor panes, preserve compact editing state, add form-question duplication, local validation/confirmation testing and unsaved-change warnings. Forms exposes URL-backed search, publication filters, sorting and pagination; submission links retain the selected response.
- Add bounded response pages and read-only inspection of saved Form revisions with the existing manager authorization. Apply `20261022000058_studio_submission_pages.sql` and `20261022000059_studio_form_revision_inspection.sql` before deploying; database types are regenerated. Gate distribution links on publication, confirm archiving, and move legacy Catalogue/Plan drawer actions into fixed shell footers. Existing publishing/revision operations remain authoritative. No hosted data changes.

### Automations operating workspace — 2026-10-08

- Replace the minimal Home, Rules and Activity presentation with a contained operational dashboard, filtered collections, execution/delivery inspectors, and a linear visual Rule Builder. Retain legacy links, flat navigation and canonical execution authority.
- Add atomic condition/action editing, disabled-by-default UI authoring with deliberate activation, canonical readiness warnings, and message-template placeholder insertion with a sample-only preview.
- Add exact RLS-scoped execution aggregates and Organization-timezone trends through a forward-only migration. Preserve historical runs and snapshotted message content; per-action history and live provider verification remain outside the recorded telemetry.

### Work operating workspace ? 2026-10-08

- Replace the sparse Work Home with a contained operational dashboard using exact backlog counts, canonical daily commitments and resource availability, bounded previews and linked activity. Keep honest empty panels and opening-hours setup states.
- Add Dispatch with URL-backed queue filters, resource assignments/free windows, a contextual scheduling/feasibility inspector and actual Location map selection. Reuse the existing authorized mutation paths and refresh every affected operating surface.
- Add compact Work List/Board views with independent status reads and exact per-stage counts; reorganize Work configuration as a type workbench and expose Resource class/capability and day-availability filters. Preserve configured transitions, tenant boundaries and overlap prevention without a schema migration.

### Communications operating workspace — 2026-10-08

- Replace the sparse Communications Home with a dense operational dashboard: readiness strip, missed calls/unread/unassigned/wrap-up attention, bounded Inbox queue and canonical call history, Today/status/activity/insights rail. Search, date and queue filters operate on tenant-scoped records; counts are exact rather than preview lengths.
- Keep Calls, Inbox split view, Numbers and configuration as canonical destinations; remove the old CRM summary from Calls and expose handler/source columns. Reuse dialer, conversation assignment/read actions and call wrap-up; unavailable senders and calling connections cannot appear ready to send.
- Expand Communications configuration into visible sections. Restore saved ordered primary/fallback routing targets before allowing edits to save, retain route-to-route destinations, and expose routing preview with failure handling. No new persistence model or migration.

### Finance operating workspace — 2026-10-08

- Replace the sparse Finance Home with a contained financial dashboard: period-scoped recorded payments, current receivables and uninvoiced quotes, attention categories, due invoices, activity, aging and financial performance. Currency totals remain separate; unsupported reminders and processor outcomes are never implied.
- Add contextual Work pricing, invoice review/issue and payment-recording drawers, searchable paginated collections, a financial report destination and compact Services & Pricing management. Finance links open canonical Work financials directly.
- Add tenant-policy-preserving database read projections and permission-checked complete summaries. Invoice snapshots, one invoice per Work item and append-only payment corrections remain unchanged. A forward migration is required before deploying the new surfaces.

### Communications dialer pop-out — 2026-10-08

- Add a compact dialer window, informed by Next-Fund's keypad and calling presentation, from New call and the active call dock. It shares the existing telephone and call actions, preserves the number draft on return, and keeps live calls under control while moving between workspaces.
- Handle blocked pop-ups and window closure without hanging up; prevent the New call form from starting another call while one is active.

### Shared calendar foundation — 2026-10-07

- CRM Follow-ups and Work Schedule now share calendar navigation, date picker, workspace frame, week/day agenda and month grid. Domain filters, records and event actions remain contextual additions.

### Operational CRM — 2026-10-07

- Recompose CRM Home around attention, today, currency-safe forecast/pipeline and event-backed Opportunity conversion. Add Customer/Opportunity search and contextual creation.
- Add canonical CRM Follow-ups with collection, day/week/month calendar, Customer/Opportunity integration, inline completion, contextual editing and immutable activity evidence. Tenant-aware references and `follow_up.manage` enforce writes in PostgreSQL and server actions.
- Replace global pipeline paging with independent per-stage previews and exact stage totals. Mark Follow-ups and conversion implemented; correct the unsupported Customer-ownership catalogue claim.

### Workspace Homes — 2026-10-07

- Add authenticated Marketing, Support and tenant AI Homes with honest starting states and explanatory operating areas. All nine workspaces now have real Home destinations in the flat tenant sidebar, subject to existing eligibility rules.
- Use Megaphone for Marketing, Headset for Support and Bot for AI; retain Wrench for Work and the global Agent's Bot rail control. Tenant AI remains separate from Platform AI Runtime and provider credentials.

### CRM — 2026-10-07

- Add first-class Opportunities, collection/detail/pipeline views and a Customer Opportunities tab. Opportunity stages classify potential business as Open, Won or Lost while existing Customer stages remain the relationship lifecycle.
- CRM Home now summarizes canonical Opportunities with exact stage counts and separate currency values. Opportunity ownership uses Membership, permissions are separate from Customer editing, and events preserve historical stage meanings. No stages are seeded; unstaged remains separate from Open.

### Documentation

- Replace the legacy documentation sprawl with a canonical documentation set covering product, domain model, architecture, UI, security, data, integrations, testing, development, deployment, operations, roadmap and ADRs.
- Replace the old undated long-form changelog format with date-first release history.
- Make `CLAUDE.md` explicitly read-only for audits/reviews/plans unless repository mutation is requested, and require explicit permission for branch/commit/push/PR or external-system mutation.
- Add `docs/public-web.md` for the specialized public publishing/domain/external-session boundary instead of scattering those rules across generic architecture documents.
- Replace the empty ADR index with individual baseline decision records preserving rationale and rejected alternatives.

---

## [2026-10-13]

- Applied the approved Customer-import database repair with append-only staging,
  source-link matching, repeat-safe completion, 100-row commits and explicit
  readiness checks. Hosted verification confirmed field preservation, tenant
  authorization and prospect search in both the local and deployed CRM. No web
  or API deployment accompanied this database change.

## [2026-10-06]

### Settings and identity

- Restored Settings as five independent scopes: Organization, Account, Access, Connections and Plan & usage.
- Removed duplicate ownership paths that placed team/access concerns under Organization settings.
- Added real editable personal profile behavior rather than a read-only email-only surface.
- Added secure signed-in password-change behavior using current-password/fresh-proof requirements.
- Added secure email-change flow with identity verification and a dedicated callback.
- Corrected Account-menu and Settings navigation behavior and tightened route ownership tests.

### Navigation and Insights

- Retired the global Insights workspace presentation.
- Preserved deep reporting/Insights routes as cross-cutting analysis rather than a canonical operator workspace.
- Restored page-level Configure controls to the surfaces that legitimately own configuration.

### Studio

- Added organization-created multi-page websites.
- Website publishing now selects one whole site revision so navigation and pages cannot drift across versions.
- Added pages, sections, navigation, starters, revision history and restore-as-new-draft behavior.
- Public hostname routing now resolves published site pages rather than only a single fixed public surface.

### Connections and provider readiness

- Added organization-managed Secrets & credentials with write/replace/disable behavior and no plaintext readback.
- Added GitHub as an organization Connection with installation/repository scoping.
- Moved connector readiness authority to the API so the UI only offers Connect when the deployment can actually support it.
- Expanded Platform Provider readiness so catalogued, configured, verified, implemented, assigned and operational states are distinguishable.

### Scheduling

- Added travel-aware scheduling feasibility for mobile resources using prior/next work and routing time.
- Travel uncertainty remains explicit rather than being treated as zero.

---

## [2026-10-05]

### AI and usage

- AI requests now check Organization entitlement before model spend.
- AI token usage is normalized into the shared Usage Event model after provider-reported usage is known.
- Configuration drafting now uses the same platform runtime-assignment model as other AI capabilities.
- Removed model-provider credential ownership from the web application where runtime selection belongs to Platform infrastructure.

### Finance and Platform commercial boundaries

- Finance Home now represents the Organization's own customer-to-business financial operations.
- Plans & Add-ons and platform portfolio economics returned to Platform Administration.
- Organization Settings → Plan & usage remains the customer-facing GildOps subscription surface.
- Platform billing subscriptions now preserve recurring items, checkout reconciliation and provider-event ordering rather than flattening a subscription to one price.
- Payment requirement was corrected to be a Launch/readiness concern rather than an initial Setup prerequisite.

### Voice

- A business Call is now one canonical record even when multiple provider legs/participants exist.
- Call completion, transfer behavior and call duration now follow the business call lifecycle rather than the first provider leg to disconnect.
- Numbers now expose their operational purpose/capabilities/readiness separately from provider internals.
- Calls gained a unified list/detail workflow with filters, outcomes, participant history and controlled recording playback.

### Booking and portal

- Work types can define booking notice, same-day, future-window and cadence policy independently of appointment duration.
- Customers can reschedule or cancel their own bookings within Organization-configured policy.
- Portal links are exchanged into dedicated sessions instead of remaining bearer secrets in every action.
- Booking can include an Organization-authored Studio Form and commit booking + response atomically.

### Proposals

- Proposal links are exchanged into dedicated review sessions.
- Accept/decline behavior is single-decision and version-aware rather than relying on repeated bearer-link submission.

### Scheduling and resources

- Work Items can have multiple Resource assignments.
- Work Types can declare resource requirements by class/capability and quantity.
- Resources can define working hours and exceptions.
- Scheduling/booking can find complete feasible sets of resources rather than a single arbitrary Resource.
- Resource feasibility remains authoritative at commit time.

---

## [2026-10-04]

### Communications

- Added the multi-channel Communications foundation for email and messaging.
- Introduced one Inbox for email and SMS conversations rather than separate parallel message applications.
- Conversation state, assignment, unread handling and customer linking now use one Communications-owned lifecycle.
- Email became a first-class Communications channel with compose, reply, attachments, provider delivery state and inbound threading.

### SMS

- Carrier delivery vocabulary is normalized at the provider boundary.
- Late or duplicate provider callbacks no longer regress delivery state or duplicate usage.
- Inbound messages are metered and correlated without allowing tenant-controlled delivery-state forgery.

### Studio forms

- Added a Studio form builder, hosted public forms and reusable form templates.
- Form submissions remain pinned to the published form revision used by the respondent.
- Forms can be placed in websites/portal/public flows without creating separate copied form definitions.

### Mobile shell

- Phone navigation became:
  - Home
  - AI
  - Menu
- The phone header was reduced to context/location rather than recreating desktop chrome.
- Menu opens the same projected navigation hierarchy rather than a separate mobile information architecture.

### Work and resources

- Work Types now explicitly state whether they are scheduled.
- Bookable work implies scheduled work.
- Field/Schedule navigation now follows actual scheduled-work capability rather than always rendering.
- Resources gained classes and capabilities as canonical configuration rather than inferred behavior.

---

## [2026-10-03]

### Scheduling UI

- Rebuilt Schedule as a real operational surface with Day, Week and Month views.
- Fixed Day/Week layout so the schedule fills the available workspace and remains usable at tablet width.
- Customer detail gained shared Location/map projections without creating CRM-owned location copies.

### Platform billing

- Added commercial purchase quote/snapshot before checkout.
- Added multi-line platform subscription checkout.
- Added negotiated provider-price support while preserving what the Organization actually reviewed.
- Checkout now buys the resolved commercial package instead of reconstructing a different package later.

### Usage, cost and allowances

- Added infrastructure-cost taxonomy and Organization storage allowance support.
- Added customer-charge composition and richer provider-cost attribution.
- Added resolved allowance behavior and allowance-aware usage rating.
- Strengthened the commercial permission boundary around commercial configuration.

### Email provider infrastructure

- Added tenant sending-domain provisioning through Resend using provider-confirmed state.
- Provider verification is authoritative; tenant input cannot simply mark a sending domain verified.

---

## [2026-10-02]

### Provider correctness

- Closed Cloudflare/Resend integration correctness and security gaps.
- Strengthened review-step UI around provider-backed configuration.
- Tightened provider state so GildOps does not present unverified external state as complete.

---

## [2026-10-01]

### Canonical operator workspaces

- Adopted the current operator workspace taxonomy:
  - CRM
  - Communications
  - Marketing
  - Support
  - Finance
  - AI
  - Automations
  - Field
  - Studio
- Began separating workspace registration from whether a real navigation row should be visible.

### Frontend/application architecture

- Refactored the application layer and bulk-read composition.
- Split Python service responsibilities more deliberately.
- Made the Agent load lazily and expanded rendered-browser test coverage.
- Established canonical screen archetypes and reset the frontend component architecture away from the old container model.

### Platform Administration

- Consolidated Platform navigation into a coherent administrative scope.
- Added commercial/provider administration surfaces without treating Platform as a customer workspace.

### Providers and domains

- Added Cloudflare DNS connector foundations and automated Vercel domain bridging.
- Added Resend Platform Provider Account and invitation-delivery lifecycle.

### Settings

- Restored Settings as an explicit landing point and normalized route ownership.
- Continued separating Calls, CRM stages and Communications configuration according to domain ownership.

---

## [2026-09-30]

### Sales → provisioning handoff

- Accepted commercial proposals can hand off into creation of the prospect's own Organization.
- Added atomic/idempotent handoff behavior and canonical configuration snapshotting.
- Setup now knows why the Organization exists and can seed its first draft from the Sales/discovery handoff instead of asking for the same information again.
- Real entitlement resolution was connected to the provisioning/setup lifecycle.

### Application architecture

- Reset the frontend architecture contract and retired the old `components/containers` model.
- Reorganized shared UI around clearer primitives, application components, features and routed surfaces.
- Rehomed the public website under Studio with a real editing workbench.
- Normalized Organization Settings routes.

### Finance / commercial navigation

- Work during this period exposed the distinction between tenant Finance and platform Plans & Add-ons.
- Subsequent 2026-10-05 work completed the correction by placing platform commercial management back under Platform Administration.

---

## [2026-09-29]

### Discovery and commercial proposal journey

- Added structured discovery requirements rather than storing discovery as an untyped flat list.
- Added provenance and unresolved-requirement handling.
- Added recommendation of real catalogue Features from discovery.
- Added a preview of the prospect's proposed GildOps configuration using the canonical workspace model.
- Added versioned commercial proposals snapshotted from real catalogue pricing.
- Added prospect-facing proposal review and acceptance.

This established the reusable pre-tenant journey:

```text
Marketing / inquiry
↓
Discovery
↓
Requirements
↓
Recommended configuration
↓
Preview
↓
Commercial proposal
↓
Acceptance
↓
Provisioning handoff
```

---

## Earlier history

Repository history before **2026-09-29** remains available in Git.

The previous changelog contained thousands of lines of mostly undated implementation narrative. That material is intentionally **not** copied into this replacement file, because doing so would preserve the exact defect this changelog is meant to fix.

If an older release/event needs to be reconstructed:

1. inspect Git commit history;
2. identify the actual commit date;
3. identify the meaningful product change;
4. add a dated historical entry only if that history still provides operational/product value.

Do not paste old implementation diaries back into this file.

---

## Entry format

New entries should use:

```markdown
## [YYYY-MM-DD]

### Area

- Meaningful product/operator change.
- Important architecture/security/compatibility consequence.
- Known limitation when it materially affects the shipped behavior.
```

For work not yet shipped:

```markdown
## [Unreleased]

- Workspace navigation now enters a contextual sidebar with Overview, eligible operating destinations and Back to Workspaces, preserving canonical URLs and the persistent Organization shell.
```

When it ships, move the entry under the actual date.

---

## Changelog rules

### Include

- meaningful new product behavior;
- meaningful behavior change;
- security/authorization change;
- migration/compatibility change;
- operationally important provider/deployment change;
- architectural change visible to future operators/developers;
- removed/deprecated behavior with real consequence.

### Do not include

- every file edited;
- mechanical refactors with no meaningful consequence;
- test count diaries;
- code comments;
- speculative roadmap items;
- detailed rationale already owned by an ADR;
- enormous implementation walkthroughs.

A changelog entry should remain understandable without reading the diff.

Exact implementation history remains in Git.
