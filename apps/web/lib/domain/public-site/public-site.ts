import { ClientWebsitesSchema, PageTemplatesSchema, PublicSiteProjectionSchema, PublicWebsiteSnapshotSchema, RevisionContextSchema, SectionPatternsSchema, SharedSiteSchema, SiteTemplatesSchema, WebsiteContentSchema, WebsiteEditorStateSchema, type ClientIdentity, type ClientWebsite, type NavigationItem, type SiteFrame, type PageTemplate, type PublicSiteProjection, type PublicWebsiteSnapshot, type RevisionContext, type SectionPattern, type SharedSite, type SiteExperience, type SiteShare, type SiteTemplate, type WebsiteContent, type WebsitePage } from '@/lib/domain/public-site/schema';
import { z } from 'zod';
import type { Db } from '@/lib/db/types';
import { TemplateSourceSchema, VisualDocumentSchema, type TemplateSource, type VisualDocument } from '@/lib/domain/public-site/visual-document';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
export type { PublicSiteProjection, PublicWebsiteSnapshot, RevisionContext, SiteExperience } from '@/lib/domain/public-site/schema';

/**
 * The one public-site engine. A website is one revision of many pages: every read and write here
 * is of a whole snapshot (pages, sections and navigation together), and publishing selects one,
 * so a visitor can never be shown parts of two revisions. The database is the authority; these
 * functions give it a typed face (the typed-RPC rule, `docs/data.md`).
 */

/**
 * People call these versions. `draft` is the newest one, `in_review` the newest once it was sent for
 * review, `saved` one that was saved over, `archived` one that used to be live.
 */
export type RevisionStatus = 'draft' | 'in_review' | 'saved' | 'published' | 'archived' | 'discarded';

/**
 * Three different things a website screen can be asked about, never one number:
 * - the **content revision** (this file: an immutable snapshot of pages and navigation);
 * - the **source revision** (the Git commit whose renderer draws it, `lib/source-revision.ts`);
 * - the **deployment** serving a hostname (provider state, outside the application).
 */
export type EditorRevision = {
  id: string;
  number: number;
  name?: string | null;
  status: RevisionStatus;
  pages: WebsitePage[];
  navigation: NavigationItem[];
  /** Absent where the website has no frame of its own to change; null while it is the built-in one. */
  frame?: SiteFrame | null;
  createdAt: string;
  /** `migration` when a GildOps release wrote the revision; `account` when someone did in Studio. */
  createdSource: 'migration' | 'account';
  updatedAt?: string | null;
  submittedAt?: string | null;
  publishedAt?: string | null;
  baseRevisionId: string | null;
  baseRevisionNumber: number | null;
  copiedFromRevisionId: string | null;
  copiedFromRevisionNumber: number | null;
  /** Started before the currently published revision: publishing it would replace newer content. */
  stale: boolean;
};

export type RevisionHistoryEntry = {
  id: string; number: number; status: RevisionStatus; createdAt: string; createdSource: 'migration' | 'account';
  publishedAt: string | null; archivedAt: string | null; discardedAt: string | null; copiedFromRevisionNumber: number | null;
  updatedAt?: string | null; name?: string | null;
  /** The member who saved it; null for one a GildOps release wrote. */
  savedBy?: string | null;
};

export type WebsiteEditorState = {
  siteId: string;
  experience: SiteExperience;
  /** The customer it is for; null for the business's own website. */
  client: ClientIdentity | null;
  shares: SiteShare[];
  published: EditorRevision | null;
  working: EditorRevision | null;
  history: RevisionHistoryEntry[];
};

function forbiddenOr(error: { code?: string; message: string }, code: string): DomainError {
  return fromDatabaseError(error, error.code === '42501' ? 'public_site.forbidden' : code);
}

function projection(value: unknown): PublicSiteProjection {
  const parsed = PublicSiteProjectionSchema.safeParse(value);
  if (!parsed.success) {
    throw new DomainError('This website can’t be shown right now.', 'public_site.invalid_projection');
  }
  return parsed.data;
}

export function snapshot(value: unknown): PublicWebsiteSnapshot {
  const parsed = PublicWebsiteSnapshotSchema.safeParse(value);
  if (!parsed.success) {
    throw new DomainError('This website can’t be shown right now.', 'public_site.invalid_projection');
  }
  return parsed.data;
}

export async function publishedGoldHomepage(db: Db): Promise<PublicSiteProjection> {
  const { data, error } = await db.rpc('published_gold_homepage');
  if (error) throw fromDatabaseError(error, 'public_site.read_failed');
  if (!data) throw new DomainError('No GildOps homepage has been published.', 'public_site.not_published');
  return projection(data);
}

/**
 * One page of GildOps' published website that a GildOps route draws (`/dialer`), from the same
 * published snapshot as the homepage; null while that revision has no page at that path.
 */
export async function publishedGoldPage(db: Db, slug: string): Promise<PublicSiteProjection | null> {
  const { data, error } = await db.rpc('published_gold_page', { p_slug: slug });
  if (error) throw fromDatabaseError(error, 'public_site.read_failed');
  return data ? projection(data) : null;
}

export async function sitePreview(db: Db, input: { organizationId: string; revisionId: string }): Promise<PublicWebsiteSnapshot> {
  const { data, error } = await db.rpc('public_site_preview', { p_organization_id: input.organizationId, p_revision_id: input.revisionId });
  if (error) throw forbiddenOr(error, 'public_site.preview_failed');
  if (!data) throw new DomainError('That website revision does not exist.', 'public_site.revision_missing');
  return snapshot(data);
}

/** The business's own website, or the client website `siteId` names; null when there is none — the caller then offers to create one. */
export async function siteEditorState(db: Db, organizationId: string, siteId?: string | null): Promise<WebsiteEditorState | null> {
  const { data, error } = await db.rpc('public_site_editor_state', { p_organization_id: organizationId, p_site_id: siteId ?? undefined });
  if (error) throw forbiddenOr(error, 'public_site.read_failed');
  if (!data) return null;
  return WebsiteEditorStateSchema.parse(data);
}

/** The business's own website, or one for `customerId`; the version it starts with. */
export async function createWebsite(db: Db, input: { organizationId: string; templateKey?: string | null; customerId?: string | null }): Promise<string> {
  const { data, error } = await db.rpc('create_public_site', { p_organization_id: input.organizationId, p_template_key: input.templateKey ?? undefined, p_customer_id: input.customerId ?? undefined });
  if (error || !data) throw forbiddenOr(error ?? { message: 'The website was not created.' }, 'public_site.create_failed');
  return data;
}

/** The newest version, started from the live website, or a copy of any earlier version made the newest. */
export async function createSiteDraft(db: Db, input: { organizationId: string; fromRevisionId?: string | null }): Promise<string> {
  const { data, error } = await db.rpc('create_public_site_draft', { p_organization_id: input.organizationId, p_from_revision_id: input.fromRevisionId ?? undefined });
  if (error || !data) throw forbiddenOr(error ?? { message: 'The draft was not created.' }, 'public_site.create_failed');
  return data;
}

/** Saves the content opened from `revisionId` as a new version, keeping the one before it; which version now holds it. */
export async function updateSiteDraft(db: Db, input: { organizationId: string; revisionId: string; content: WebsiteContent }): Promise<string> {
  const content = WebsiteContentSchema.parse(input.content);
  const { data, error } = await db.rpc('update_public_site_draft', {
    p_organization_id: input.organizationId, p_revision_id: input.revisionId,
    p_pages: content.pages, p_navigation: content.navigation,
    // Sent only for a website that has a frame; leaving it out leaves a stored one as it is.
    ...(content.frame === undefined ? {} : { p_frame: content.frame ?? {} }),
  });
  if (error || !data) throw forbiddenOr(error ?? { message: 'The website was not saved.' }, 'public_site.update_failed');
  return data;
}

/** Gives a version a name, or takes it away. */
export async function nameSiteVersion(db: Db, input: { organizationId: string; revisionId: string; name: string }): Promise<void> {
  const { error } = await db.rpc('name_public_site_version', { p_organization_id: input.organizationId, p_revision_id: input.revisionId, p_name: input.name });
  if (error) throw forbiddenOr(error, 'public_site.update_failed');
}

/** The websites this business is building for its customers. */
export async function listClientWebsites(db: Db, organizationId: string): Promise<ClientWebsite[]> {
  const { data, error } = await db.rpc('client_websites', { p_organization_id: organizationId });
  if (error) throw forbiddenOr(error, 'public_site.read_failed');
  return ClientWebsitesSchema.parse(data);
}

export async function saveClientDetails(db: Db, input: { organizationId: string; siteId: string; details: Record<Exclude<keyof ClientIdentity, 'customerId'>, string> }): Promise<void> {
  const { error } = await db.rpc('save_client_website_details', { p_organization_id: input.organizationId, p_site_id: input.siteId, p_details: { ...input.details, accent: input.details.accent.trim().toLowerCase() } });
  if (error) throw forbiddenOr(error, 'public_site.update_failed');
}

/** Puts a client website's version in the client's own account. `public_site.stale` until the client approved it or the person confirmed going without. */
export async function handOverWebsite(db: Db, input: { organizationId: string; revisionId: string; toOrganizationId: string; withoutApproval?: boolean }): Promise<string> {
  const { data, error } = await db.rpc('hand_over_client_website', {
    p_organization_id: input.organizationId, p_revision_id: input.revisionId, p_to_organization_id: input.toOrganizationId, p_without_approval: input.withoutApproval ?? false,
  });
  if (error || !data) throw forbiddenOr(error ?? { message: 'The website was not handed over.' }, 'public_site.transition_failed');
  return data;
}

export async function createShare(db: Db, input: { organizationId: string; revisionId: string; recipient?: string }): Promise<string> {
  const { data, error } = await db.rpc('create_public_site_share', { p_organization_id: input.organizationId, p_revision_id: input.revisionId, p_recipient: input.recipient });
  if (error || !data) throw forbiddenOr(error ?? { message: 'The link was not created.' }, 'public_site.share_failed');
  return data;
}

/** The same link, on another version. */
export async function pointShare(db: Db, input: { organizationId: string; shareId: string; revisionId: string }): Promise<void> {
  const { error } = await db.rpc('point_public_site_share', { p_organization_id: input.organizationId, p_share_id: input.shareId, p_revision_id: input.revisionId });
  if (error) throw forbiddenOr(error, 'public_site.share_failed');
}

export async function revokeShare(db: Db, input: { organizationId: string; shareId: string }): Promise<void> {
  const { error } = await db.rpc('revoke_public_site_share', { p_organization_id: input.organizationId, p_share_id: input.shareId });
  if (error) throw forbiddenOr(error, 'public_site.share_failed');
}

/** What a private link opens; null once it has ended, or if it never existed. */
export async function sharedSite(db: Db, token: string): Promise<SharedSite | null> {
  const { data, error } = await db.rpc('shared_public_site', { p_token: token });
  if (error) throw fromDatabaseError(error, 'public_site.read_failed');
  return data ? SharedSiteSchema.parse(data) : null;
}

export async function answerShare(db: Db, input: { token: string; revisionId: string; response: 'approved' | 'changes_requested'; name: string; note?: string }): Promise<void> {
  const { error } = await db.rpc('answer_public_site_share', { p_token: input.token, p_revision_id: input.revisionId, p_response: input.response, p_name: input.name, p_note: input.note });
  if (error) throw fromDatabaseError(error, 'public_site.share_failed');
}

export async function submitSiteRevision(db: Db, organizationId: string, revisionId: string): Promise<void> {
  const { error } = await db.rpc('submit_public_site_revision', { p_organization_id: organizationId, p_revision_id: revisionId });
  if (error) throw forbiddenOr(error, 'public_site.transition_failed');
}

/**
 * Publishing a revision started before the current published one is refused (`public_site.stale`)
 * unless `replaceNewer` says the person chose to replace that newer content.
 */
export async function publishSiteRevision(db: Db, organizationId: string, revisionId: string, options: { replaceNewer?: boolean } = {}): Promise<void> {
  const { error } = await db.rpc('publish_public_site_revision', {
    p_organization_id: organizationId, p_revision_id: revisionId, p_replace_newer: options.replaceNewer ?? false,
  });
  if (error) throw forbiddenOr(error, error.code === 'GD002' ? 'public_site.stale' : 'public_site.transition_failed');
}

/** Ends the working draft (or a revision in review) unpublished. It stays in history, read-only. */
export async function discardSiteDraft(db: Db, organizationId: string, revisionId: string): Promise<void> {
  const { error } = await db.rpc('discard_public_site_draft', { p_organization_id: organizationId, p_revision_id: revisionId });
  if (error) throw forbiddenOr(error, 'public_site.transition_failed');
}

/** Where one revision stands against the published one, and which experience draws it. */
export async function siteRevisionContext(db: Db, input: { organizationId: string; revisionId: string }): Promise<RevisionContext> {
  const { data, error } = await db.rpc('public_site_revision_context', { p_organization_id: input.organizationId, p_revision_id: input.revisionId });
  if (error) throw forbiddenOr(error, 'public_site.preview_failed');
  if (!data) throw new DomainError('That website revision does not exist.', 'public_site.revision_missing');
  return RevisionContextSchema.parse(data);
}

export async function listSiteTemplates(db: Db): Promise<SiteTemplate[]> {
  const { data, error } = await db.rpc('list_site_templates');
  if (error) throw fromDatabaseError(error, 'public_site.templates_failed');
  return SiteTemplatesSchema.parse(data ?? []);
}

export async function listPageTemplates(db: Db): Promise<PageTemplate[]> {
  const { data, error } = await db.rpc('list_page_templates');
  if (error) throw fromDatabaseError(error, 'public_site.templates_failed');
  return PageTemplatesSchema.parse(data ?? []);
}

export async function listSectionPatterns(db: Db): Promise<SectionPattern[]> {
  const { data, error } = await db.rpc('list_section_patterns');
  if (error) throw fromDatabaseError(error, 'public_site.templates_failed');
  return SectionPatternsSchema.parse(data ?? []);
}

// ---------------------------------------------------------------------------------------------
// Composition templates: a business's own, with immutable numbered versions.
// ---------------------------------------------------------------------------------------------

export const CompositionTemplateSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  /** The newest version. */
  version: z.number().int().min(1),
  updatedAt: z.string(),
}).strict();
export type CompositionTemplate = z.infer<typeof CompositionTemplateSchema>;

/**
 * Saves a document as a new template (no `templateId`) or as the next version of one. Earlier
 * versions, and every composition made from them, are unchanged.
 */
export async function saveCompositionTemplate(db: Db, input: { organizationId: string; templateId: string | null; name: string; document: VisualDocument }): Promise<TemplateSource> {
  const document = VisualDocumentSchema.parse(input.document);
  const { data, error } = await db.rpc('save_composition_template', {
    // A new template is asked for with no id: SQL null, which the generated argument type does not spell.
    p_organization_id: input.organizationId, p_template_id: input.templateId as string, p_name: input.name, p_document: document,
  });
  if (error) throw forbiddenOr(error, 'public_site.template_failed');
  return TemplateSourceSchema.parse(data);
}

export async function listCompositionTemplates(db: Db, organizationId: string): Promise<CompositionTemplate[]> {
  const { data, error } = await db.rpc('list_composition_templates', { p_organization_id: organizationId });
  if (error) throw forbiddenOr(error, 'public_site.template_failed');
  return z.array(CompositionTemplateSchema).parse(data ?? []);
}

/** One template version's document, exactly as saved. */
export async function compositionTemplateDocument(db: Db, input: { organizationId: string } & TemplateSource): Promise<VisualDocument> {
  const { data, error } = await db.rpc('composition_template_document', {
    p_organization_id: input.organizationId, p_template_id: input.templateId, p_version: input.version,
  });
  if (error) throw forbiddenOr(error, 'public_site.template_failed');
  return VisualDocumentSchema.parse(data);
}
