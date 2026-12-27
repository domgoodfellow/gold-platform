'use server';

import { updateTag, revalidatePath } from 'next/cache';
import { WebsiteContentSchema, type WebsiteContent } from '@/lib/domain/public-site/schema';
import { getDb } from '@/lib/db/server';
import { requireOrganization } from '@/lib/route/organization';
import { DomainError } from '@/lib/domain/errors';
import { GOLD_HOMEPAGE_CACHE_TAG } from '@/lib/domain/public-site/cached';
import { compositionTemplateDocument, createShare, createSiteDraft, createWebsite, handOverWebsite, listClientWebsites, listCompositionTemplates, nameSiteVersion, pointShare, publishSiteRevision, revokeShare, saveClientDetails, saveCompositionTemplate, submitSiteRevision, updateSiteDraft, type CompositionTemplate } from '@/lib/domain/public-site/public-site';
import { readVisualDocument, type TemplateSource, type VisualDocument } from '@/lib/domain/public-site/visual-document';

export type WebsiteActionState = { error: string | null; success?: string; /** The version the saved content is in. */ versionId?: string; /** The client website just created. */ siteId?: string; /** The refusal was a stale revision: offer to replace the newer one. */ stale?: boolean };

function ids(formData: FormData) {
  return { organizationId: String(formData.get('organizationId') ?? ''), revisionId: String(formData.get('revisionId') ?? '') };
}

function failure(error: unknown): WebsiteActionState {
  if (error instanceof DomainError) return { error: error.message };
  return { error: error instanceof Error ? error.message : 'The website could not be changed.' };
}

const refresh = (organizationId: string) => revalidatePath(`/organizations/${organizationId}/studio/website`);

/** The business creating its own website, or one for a customer, blank or from a starter. No hostname is involved. */
export async function createWebsiteAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const { organizationId } = ids(formData);
  await requireOrganization(organizationId);
  const templateKey = String(formData.get('templateKey') ?? '').trim() || null;
  const customerId = String(formData.get('customerId') ?? '').trim() || null;
  let siteId: string | undefined;
  try {
    const db = await getDb();
    await createWebsite(db, { organizationId, templateKey, customerId });
    if (customerId) siteId = (await listClientWebsites(db, organizationId)).find((site) => site.customerId === customerId)?.siteId;
  }
  catch (error) { return failure(error); }
  refresh(organizationId);
  if (siteId) return { error: null, siteId };
  return { error: null, success: 'Website created.' };
}

/** The newest version made from the live website, or — with `fromRevisionId` — from an earlier version, which stays where it is. */
export async function createDraftAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const { organizationId } = ids(formData);
  await requireOrganization(organizationId);
  const fromRevisionId = String(formData.get('fromRevisionId') ?? '').trim() || null;
  try { await createSiteDraft(await getDb(), { organizationId, fromRevisionId }); }
  catch (error) { return failure(error); }
  refresh(organizationId);
  return { error: null, success: fromRevisionId ? 'Opened as the newest version.' : 'Ready to edit.' };
}

/** The website's content as the form carries it, or why it cannot be saved. */
function readContent(formData: FormData): { content: WebsiteContent } | { error: string } {
  const parsed = WebsiteContentSchema.safeParse(JSON.parse(String(formData.get('content') ?? 'null')));
  return parsed.success ? { content: parsed.data } : { error: parsed.error.issues[0]?.message ?? 'The website could not be saved.' };
}

/** Every save is a new version; the one before it stays in history. */
export async function saveDraftAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  let versionId: string;
  try {
    const read = readContent(formData);
    if ('error' in read) return read;
    versionId = await updateSiteDraft(await getDb(), { ...identity, content: read.content });
  } catch (error) { return failure(error); }
  refresh(identity.organizationId);
  return { error: null, success: 'Version saved.', versionId };
}

/** Names a version so it can be found again; an empty name takes it away. */
export async function nameVersionAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  try { await nameSiteVersion(await getDb(), { ...identity, name: String(formData.get('name') ?? '') }); }
  catch (error) { return failure(error); }
  refresh(identity.organizationId);
  return { error: null, success: 'Version named.' };
}

export async function submitRevisionAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  try { await submitSiteRevision(await getDb(), identity.organizationId, identity.revisionId); }
  catch (error) { return failure(error); }
  refresh(identity.organizationId);
  return { error: null, success: 'Sent for review.' };
}

/**
 * Publishes the version being looked at. Changes not saved yet come with it (`content`), and are
 * saved as a version first. A version started before the live one is refused unless the person
 * confirmed replacing that newer content (`replaceNewer`).
 */
export async function publishRevisionAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  const replaceNewer = formData.get('replaceNewer') === 'true';
  let versionId = identity.revisionId;
  try {
    const db = await getDb();
    if (formData.has('content')) {
      const read = readContent(formData);
      if ('error' in read) return read;
      versionId = await updateSiteDraft(db, { ...identity, content: read.content });
    }
    await publishSiteRevision(db, identity.organizationId, versionId, { replaceNewer });
  } catch (error) {
    // The changes may already be saved as a version: the page is told which.
    refresh(identity.organizationId);
    const stale = error instanceof DomainError && error.code === 'public_site.stale';
    return { ...failure(error), ...(stale ? { stale } : {}), ...(versionId !== identity.revisionId ? { versionId } : {}) };
  }
  // Saves and review transitions never touch public output. This is deliberately the only
  // website action that expires the anonymous projection.
  updateTag(GOLD_HOMEPAGE_CACHE_TAG);
  refresh(identity.organizationId);
  return { error: null, success: 'Published.', versionId };
}

const DETAILS = ['displayName', 'tagline', 'intro', 'contactEmail', 'contactPhone', 'address', 'accent'] as const;

export async function saveClientDetailsAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const { organizationId } = ids(formData);
  await requireOrganization(organizationId);
  const details = Object.fromEntries(DETAILS.map((key) => [key, String(formData.get(key) ?? '')])) as Record<(typeof DETAILS)[number], string>;
  try { await saveClientDetails(await getDb(), { organizationId, siteId: String(formData.get('siteId') ?? ''), details }); }
  catch (error) { return failure(error); }
  refresh(organizationId);
  return { error: null, success: 'Details saved.' };
}

export async function handOverWebsiteAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  const toOrganizationId = String(formData.get('toOrganizationId') ?? '');
  try { await handOverWebsite(await getDb(), { ...identity, toOrganizationId, withoutApproval: formData.get('withoutApproval') === 'true' }); }
  catch (error) { return failure(error); }
  refresh(toOrganizationId);
  return { error: null, success: 'It is the newest version in their account now.' };
}

/** Private links: a new one, the same one on another version, or one turned off. */
export async function shareAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  const shareId = String(formData.get('shareId') ?? '');
  const operation = String(formData.get('operation') ?? '');
  try {
    const db = await getDb();
    if (operation === 'revoke') await revokeShare(db, { organizationId: identity.organizationId, shareId });
    else if (operation === 'point') await pointShare(db, { ...identity, shareId });
    else await createShare(db, { ...identity, recipient: String(formData.get('recipient') ?? '') });
  } catch (error) { return failure(error); }
  refresh(identity.organizationId);
  return { error: null, success: operation === 'revoke' ? 'Link turned off.' : operation === 'point' ? 'The link shows this version now.' : 'Link created.' };
}

export type CompositionTemplateResult =
  | { error: string }
  | { source: TemplateSource; templates: CompositionTemplate[] };

/**
 * Saves a composition as a new template of the business's own, or as the next version of one. The
 * composition it came from is not changed here: the caller pins it to the returned version.
 */
export async function saveCompositionTemplateAction(input: { organizationId: string; templateId: string | null; name: string; document: unknown }): Promise<CompositionTemplateResult> {
  const { db } = await requireOrganization(input.organizationId);
  const document = readVisualDocument(input.document);
  if (!document) return { error: 'This composition cannot be saved as a template until it is complete.' };
  try {
    const source = await saveCompositionTemplate(db, { organizationId: input.organizationId, templateId: input.templateId, name: input.name, document });
    return { source, templates: await listCompositionTemplates(db, input.organizationId) };
  } catch (error) { return failure(error) as { error: string }; }
}

/** One version of one of the business's templates, to make a composition from or update one to. */
export async function compositionTemplateDocumentAction(input: { organizationId: string } & TemplateSource): Promise<{ error: string } | { document: VisualDocument }> {
  const { db } = await requireOrganization(input.organizationId);
  try { return { document: await compositionTemplateDocument(db, input) }; }
  catch (error) { return failure(error) as { error: string }; }
}
