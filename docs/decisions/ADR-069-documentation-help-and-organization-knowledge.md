# ADR-069 — Documentation ownership, product Help and organization Knowledge

**Date:** 2026-12-21
**Status:** Accepted (owner work order "Phase 1 of the GildOps Documentation and Knowledge architecture", 2026-12-21). Built and tested against local PostgreSQL on a disposable stack; no hosted migration or deployment.
**Supersedes:** None
**Superseded by:** ADR-070, the *Contextual Help* future boundary only

## Context

GildOps had three kinds of documentation with no stated owner:

- engineering documentation in the repository's `docs/`;
- ten product Help articles written as data inside application code (`apps/web/lib/help/articles.ts`), with no review date, owner or publication state;
- Library → Knowledge, which listed only the published websites that AI agents answer from.

There was nowhere for a business to write its own procedures, policies or training material. GildOps' own operating handbook (onboarding, implementation, handover, escalation) had no home either. A review proposed a Platform Administration → Documentation destination for it, which would contradict ADR-057: commercial and operating procedures belong to GildOps' operating organization, not to Platform.

## Decision

1. **Three owners.**
   - **Engineering documentation** (architecture, domain model, decisions, data, testing, deployment and technical runbooks) stays in the repository. It is never imported into Help or into any organization's Knowledge.
   - **Product Help** explains how to use GildOps. GildOps writes it, every organization reads the same articles, and it lives in Git.
   - **Organization Knowledge** is what one organization writes for itself: procedures, manuals, policies, service information, training material and FAQs. Library → Knowledge is its one home. There is no Knowledge destination under AI.
2. **Help content is separate from application code.** Each Help article is a Markdown file with a validated header in `apps/web/content/help/`. The header carries a stable id, slug, title, summary, category, keywords, related articles, an optional product destination, publication status, audience, revision, last-reviewed date, owner and locale. A registered test checks the whole catalog: unique ids and slugs, known categories and statuses, required fields, related articles that exist and are published, and destinations that name a registered area or settings target, never a raw path. The server reads the catalog and sends only published articles to the browser. Search is predictable and runs in the application: title, keywords, headings, summary, then body text, with every word required. There are no embeddings and no external search service.
3. **One Markdown subset for both.** Help and Knowledge articles share one parser and renderer for a deliberately small Markdown subset: headings, paragraphs, numbered and bulleted lists, bold, inline code and links. It produces React elements and never inserts HTML. A link is kept only if it goes to a web address, an email address or (in Help) another Help article; anything else is shown as plain text.
4. **Knowledge articles are organization records with revisions.** `knowledge_articles` holds an article's lifecycle (draft, published, archived), a pointer to its published revision and its working draft, and a version number used to detect conflicts. `knowledge_article_revisions` holds each revision's number, title, summary, category, body, change note and author.
   - A published revision never changes again; the database refuses any edit to it.
   - Editing a published article creates a draft. Readers keep seeing the published revision until a draft is published over it.
   - Restoring an earlier revision copies it into the draft. Every revision is kept.
   - Every change names the version it was based on. A change based on an older version is refused, so nobody's work is overwritten silently.
   - Archiving takes an article out of the list and search but keeps its history. It can be restored.
   - Every change goes through a database function that checks permission and records an event. Signed-in users cannot write the tables directly.
5. **Three permissions, held in the organization.**
   - `knowledge.read` shows published articles.
   - `knowledge.edit` creates articles, saves and discards drafts, restores revisions, and reads drafts and history.
   - `knowledge.publish` publishes, archives and restores from the archive.

   No existing role loses anything. Every role receives `knowledge.read`. Roles that change business settings, and roles that hold every earlier permission, also receive edit and publish. Industry templates and unapplied setup drafts get the same additions. Articles need no plan feature: Library is shared organization infrastructure. The Knowledge websites list keeps its existing gate (`ai-agents`).
6. **Isolation.** Both tables carry the organization, and a revision can only belong to an article in the same organization (composite foreign key). Row-level security limits reading to the caller's own active membership. A published article is readable with `knowledge.read`; a draft, an archived article and history need `knowledge.edit`. Platform staff authority never stands in for membership, so GildOps staff cannot read another organization's handbook. No identifier for GildOps' own organization is written anywhere.
7. **Lifecycle, human visibility, AI eligibility and external publication are four separate facts.** In Phase 1 only the first two exist:
   - "Published" means visible to the organization's own members. It is not public.
   - Signed-out visitors cannot read articles, and no public route shows them.
   - No AI agent reads native articles. Agents keep answering from published websites only (`ai_assistant_knowledge_sources`), and nothing links articles to an agent.
   - Nothing is searched across organizations, and nothing is shared outside the organization.
8. **GildOps uses the same feature as everyone else.** GildOps' operating handbook is Knowledge in GildOps' operating organization, with the same permissions and screens as any other organization's Knowledge (ADR-057). Administration does not get a Documentation destination. Administration keeps platform infrastructure and technical runbooks, and those runbooks stay in the repository.
9. **Help, Contact GildOps Support, an organization's Support workspace and organization Knowledge stay four separate destinations.**

## Future boundaries (not built)

- **AI retrieval.** An agent may use an article only when all of these hold: the organization authorized it; the source is explicitly marked eligible; the assistant or deployment is permitted to use it; it reads only a published revision; the person or audience asking is allowed to see it; archiving or revoking eligibility removes it at once; and every answer cites the revision it used (published revisions never change, and headings carry stable anchors, so a citation can name a section). Eligibility will be a separate, explicit record, never implied by publication. Uploaded documents and approved external resources will be further source types under the same rules. Native articles will never reach an agent by being published to a public website and read back from it.
- **Public documentation.** Public `/docs` pages will be a separate presentation of Help articles explicitly approved for it (the `audience` header). They will reuse the same files and add no second copy of the content.
- **Customer-facing help centers.** An organization's public help center will publish explicitly selected Knowledge revisions through Studio. Publishing internally will never publish externally.
- **Localization.** Each Help file carries `locale`. Translations will be sibling files with the same `id`; the catalog's uniqueness check will then key on `id` and `locale` together. Knowledge articles will need a locale on each revision or a translation per article. Phase 1 has English only.
- **Contextual Help.** A page will name the Help article for it by the article's `id`; articles already name their destination by navigation key, so the link can be checked in both directions. *Superseded by ADR-070: no page names its articles; each article names the pages it is for, and the page's location finds them.*
- **Portability.** Articles and every revision are Markdown with plain metadata; an organization export will include them as files with their history.

## Consequences

- A role that should not read the handbook must have `knowledge.read` removed by an administrator; every role receives it by default.
- Help changes ship with the application. There is no Help editor in the product.
- The Markdown subset is small on purpose. Tables, images and embedded HTML are not supported until a real article needs them.
- Revision history grows by one row each time a draft is started or published. Saving a draft updates it in place.
- An article page and a Help article page are reading pages: their title stays visible under a trail that also names them (ui-system.md, Reading title). The editor and history are operational pages and keep the ordinary one-name rule.
- Search is a substring match over the readable text, exact about accents, with no index. It suits a handbook of hundreds of articles; full-text search is a later change behind the same function.

## Rejected alternatives

- **Platform Administration → Documentation for GildOps' handbook.** Rejected: contradicts ADR-057's split between infrastructure and the operating organization, and would build a second documentation system for one tenant.
- **Storing articles as Studio website pages so agents can answer from them.** Rejected: that would make internal procedures public and read them back by scraping.
- **A hosted CMS or executable MDX for Help.** Rejected: nothing yet needs it, and executable content would be code under another name.
- **One mutable row per article.** Rejected: readers would see unfinished edits, and history could be rewritten.

## Relationship to earlier decisions

- **ADR-057:** applied. GildOps' operating procedures belong to its operating organization; Administration keeps infrastructure.
- **ADR-064:** kept. Library lists Knowledge sources, and an agent's own Knowledge section assigns the websites it answers from.
- **ADR-065:** precedent. Permissions are split by what a person may do, and are added without removing existing access.
