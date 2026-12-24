'use server';

import { updateTag, revalidatePath } from 'next/cache';
import { WebsiteContentSchema } from '@/lib/domain/public-site/schema';
import { getDb } from '@/lib/db/server';
import { requireOrganization } from '@/lib/route/organization';
import { DomainError } from '@/lib/domain/errors';
import { GOLD_HOMEPAGE_CACHE_TAG } from '@/lib/domain/public-site/cached';
import { compositionTemplateDocument, createSiteDraft, createWebsite, discardSiteDraft, listCompositionTemplates, publishSiteRevision, saveCompositionTemplate, submitSiteRevision, updateSiteDraft, type CompositionTemplate } from '@/lib/domain/public-site/public-site';
import { readVisualDocument, type TemplateSource, type VisualDocument } from '@/lib/domain/public-site/visual-document';

export type WebsiteActionState = { error: string | null; success?: string; /** The refusal was a stale revision: offer to replace the newer one. */ stale?: boolean };

function ids(formData: FormData) {
  return { organizationId: String(formData.get('organizationId') ?? ''), revisionId: String(formData.get('revisionId') ?? '') };
}

function failure(error: unknown): WebsiteActionState {
  if (error instanceof DomainError) return { error: error.message };
  return { error: error instanceof Error ? error.message : 'The website could not be changed.' };
}

const refresh = (organizationId: string) => revalidatePath(`/organizations/${organizationId}/studio/website`);

/** The business creating its own website, blank or from a starter. No hostname is involved. */
export async function createWebsiteAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const { organizationId } = ids(formData);
  await requireOrganization(organizationId);
  const templateKey = String(formData.get('templateKey') ?? '').trim() || null;
  try { await createWebsite(await getDb(), { organizationId, templateKey }); }
  catch (error) { return failure(error); }
  refresh(organizationId);
  return { error: null, success: 'Website created.' };
}

/** A working draft from the published website, or — with `fromRevisionId` — from an earlier revision. */
export async function createDraftAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const { organizationId } = ids(formData);
  await requireOrganization(organizationId);
  const fromRevisionId = String(formData.get('fromRevisionId') ?? '').trim() || null;
  try { await createSiteDraft(await getDb(), { organizationId, fromRevisionId }); }
  catch (error) { return failure(error); }
  refresh(organizationId);
  return { error: null, success: fromRevisionId ? 'Restored as a new draft.' : 'Draft ready.' };
}

export async function saveDraftAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  try {
    const parsed = WebsiteContentSchema.safeParse(JSON.parse(String(formData.get('content') ?? 'null')));
    if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'The website could not be saved.' };
    await updateSiteDraft(await getDb(), { ...identity, content: parsed.data });
  } catch (error) { return failure(error); }
  refresh(identity.organizationId);
  return { error: null, success: 'Draft saved.' };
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
 * Publishing a revision started before the current published one is refused unless the person
 * confirmed replacing that newer content (`replaceNewer`).
 */
export async function publishRevisionAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  const replaceNewer = formData.get('replaceNewer') === 'true';
  try { await publishSiteRevision(await getDb(), identity.organizationId, identity.revisionId, { replaceNewer }); }
  catch (error) {
    if (error instanceof DomainError && error.code === 'public_site.stale') return { error: error.message, stale: true };
    return failure(error);
  }
  // Draft saves and review transitions never touch public output. This is deliberately the only
  // website action that expires the anonymous projection.
  updateTag(GOLD_HOMEPAGE_CACHE_TAG);
  refresh(identity.organizationId);
  return { error: null, success: 'Published.' };
}

/**
 * A stale draft set aside for the published website: the working revision is discarded (it stays in
 * history and can be restored) and a new draft starts from the published revision, so it is not
 * stale. Should the second step fail, no draft is open and the editor offers to create one.
 */
export async function restartFromPublishedAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  const db = await getDb();
  try {
    await discardSiteDraft(db, identity.organizationId, identity.revisionId);
    await createSiteDraft(db, { organizationId: identity.organizationId, fromRevisionId: null });
  } catch (error) {
    refresh(identity.organizationId);
    return failure(error);
  }
  refresh(identity.organizationId);
  return { error: null, success: 'New draft started from the published website.' };
}

/** Ends the working draft unpublished; it stays in history, read-only. Public output is untouched. */
export async function discardDraftAction(_state: WebsiteActionState, formData: FormData): Promise<WebsiteActionState> {
  const identity = ids(formData);
  await requireOrganization(identity.organizationId);
  try { await discardSiteDraft(await getDb(), identity.organizationId, identity.revisionId); }
  catch (error) { return failure(error); }
  refresh(identity.organizationId);
  return { error: null, success: 'Draft discarded.' };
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
