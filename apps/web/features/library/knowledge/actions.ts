'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db/server';
import { DomainError } from '@/lib/domain/errors';
import {
  changeKnowledgeArticle,
  createKnowledgeArticle,
  restoreKnowledgeRevision,
  saveKnowledgeDraft,
  type KnowledgeArticleText,
} from '@/lib/domain/knowledge/articles';
import { knowledgeArticleHref, knowledgeHref } from '@/lib/route/library';
import { requireOrganization } from '@/lib/route/organization';

/**
 * Library → Knowledge article writes (ADR-069). Each is one database function that checks the
 * member's permission and the version the change was based on; nothing here decides either. A
 * refusal comes back as a sentence; `stale` says another person's change came first, so the
 * editor keeps what was typed.
 */
export type KnowledgeActionState = { error: string | null; stale?: boolean; version?: number; savedAt?: number };

function text(form: FormData): KnowledgeArticleText {
  return {
    title: String(form.get('title') ?? ''),
    summary: String(form.get('summary') ?? ''),
    category: String(form.get('category') ?? ''),
    body: String(form.get('body') ?? ''),
    changeNote: String(form.get('changeNote') ?? ''),
  };
}

function ids(form: FormData) {
  return {
    organizationId: String(form.get('organizationId') ?? ''),
    articleId: String(form.get('articleId') ?? ''),
    version: Number(form.get('version') ?? 0),
  };
}

function refused(error: unknown): KnowledgeActionState {
  if (error instanceof DomainError) return { error: error.message, stale: error.code === 'knowledge.stale' };
  throw error;
}

function refresh(organizationId: string, articleId?: string) {
  revalidatePath(knowledgeHref(organizationId));
  if (articleId) revalidatePath(knowledgeArticleHref(organizationId, articleId));
}

export async function createKnowledgeArticleAction(_previous: KnowledgeActionState, form: FormData): Promise<KnowledgeActionState> {
  const { organizationId } = ids(form);
  await requireOrganization(organizationId);
  let created: { articleId: string };
  try {
    created = await createKnowledgeArticle(await getDb(), organizationId, text(form));
  } catch (error) {
    return refused(error);
  }
  refresh(organizationId);
  redirect(`${knowledgeArticleHref(organizationId, created.articleId, 'edit')}?saved=1`);
}

export async function saveKnowledgeDraftAction(_previous: KnowledgeActionState, form: FormData): Promise<KnowledgeActionState> {
  const { organizationId, articleId, version } = ids(form);
  await requireOrganization(organizationId);
  try {
    const next = await saveKnowledgeDraft(await getDb(), organizationId, articleId, version, text(form));
    refresh(organizationId, articleId);
    return { error: null, version: next, savedAt: Date.now() };
  } catch (error) {
    return refused(error);
  }
}

/** Saves what is in the editor, then publishes it, as two checked steps on one version chain. */
export async function publishKnowledgeDraftAction(_previous: KnowledgeActionState, form: FormData): Promise<KnowledgeActionState> {
  const { organizationId, articleId, version } = ids(form);
  await requireOrganization(organizationId);
  try {
    const db = await getDb();
    const saved = form.get('unsaved') === '1' ? await saveKnowledgeDraft(db, organizationId, articleId, version, text(form)) : version;
    await changeKnowledgeArticle(db, 'publish_knowledge_article', organizationId, articleId, saved);
  } catch (error) {
    return refused(error);
  }
  refresh(organizationId, articleId);
  redirect(`${knowledgeArticleHref(organizationId, articleId)}?published=1`);
}

const COMMANDS = {
  publish: 'publish_knowledge_article',
  discard: 'discard_knowledge_article_draft',
  archive: 'archive_knowledge_article',
  unarchive: 'unarchive_knowledge_article',
} as const;

/** Publish, discard the draft, archive or restore from the archive, from the article's page. */
export async function changeKnowledgeArticleAction(_previous: KnowledgeActionState, form: FormData): Promise<KnowledgeActionState> {
  const { organizationId, articleId, version } = ids(form);
  const operation = String(form.get('operation') ?? '') as keyof typeof COMMANDS;
  if (!(operation in COMMANDS)) return { error: 'That change is not available.' };
  await requireOrganization(organizationId);
  try {
    await changeKnowledgeArticle(await getDb(), COMMANDS[operation], organizationId, articleId, version);
  } catch (error) {
    return refused(error);
  }
  refresh(organizationId, articleId);
  redirect(`${knowledgeArticleHref(organizationId, articleId)}?done=${operation}`);
}

export async function restoreKnowledgeRevisionAction(_previous: KnowledgeActionState, form: FormData): Promise<KnowledgeActionState> {
  const { organizationId, articleId, version } = ids(form);
  await requireOrganization(organizationId);
  try {
    await restoreKnowledgeRevision(await getDb(), organizationId, articleId, String(form.get('revisionId') ?? ''), version);
  } catch (error) {
    return refused(error);
  }
  refresh(organizationId, articleId);
  redirect(`${knowledgeArticleHref(organizationId, articleId, 'edit')}?restored=1`);
}
