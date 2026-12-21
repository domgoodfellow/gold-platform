import type { Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError, type DatabaseErrorLike } from '@/lib/domain/errors';
import { requireActor } from '@/lib/domain/tenancy/actor';
import { memberDisplayNames } from '@/lib/domain/tenancy/members';

/**
 * Organization Knowledge articles (ADR-069): an organization's own procedures, policies and
 * training material in Library → Knowledge. Every read runs as the caller, so row-level security
 * decides what they see; every change is one database function that checks permission and the
 * version the change was based on. "Published" is internal to the organization: nothing here is
 * public, signed-out, cross-organization or offered to an AI agent.
 */

export type KnowledgeArticleStatus = 'draft' | 'published' | 'archived';
export const KNOWLEDGE_STATUSES: readonly KnowledgeArticleStatus[] = ['draft', 'published', 'archived'];
export const KNOWLEDGE_PAGE_SIZE = 25;

export type KnowledgeArticleRow = {
  id: string; status: KnowledgeArticleStatus; version: number; updatedAt: string; updatedBy: string;
  hasDraft: boolean; hasPublished: boolean;
  title: string; summary: string; category: string; revisionNumber: number;
};

export type KnowledgeArticlePage = { rows: KnowledgeArticleRow[]; total: number; page: number; pageSize: number; categories: string[] };

export type KnowledgeRevision = {
  id: string; revisionNumber: number; title: string; summary: string; category: string; body: string; changeNote: string;
  createdBy: string; createdAt: string; updatedBy: string; updatedAt: string;
  publishedBy: string | null; publishedAt: string | null; restoredFromRevisionId: string | null;
};

export type KnowledgeArticle = {
  id: string; organizationId: string; status: KnowledgeArticleStatus; version: number;
  createdBy: string; createdAt: string; updatedBy: string; updatedAt: string; archivedAt: string | null;
  draft: KnowledgeRevision | null; published: KnowledgeRevision | null;
};

export type KnowledgeArticleText = { title: string; summary: string; category: string; body: string; changeNote?: string };

type RevisionRow = {
  id: string; revision_number: number; title: string; summary: string; category: string; body: string; change_note: string;
  created_by: string; created_at: string; updated_by: string; updated_at: string;
  published_by: string | null; published_at: string | null; restored_from_revision_id: string | null;
};
const REVISION_COLUMNS = 'id, revision_number, title, summary, category, body, change_note, created_by, created_at, updated_by, updated_at, published_by, published_at, restored_from_revision_id';

function revision(row: RevisionRow): KnowledgeRevision {
  return {
    id: row.id, revisionNumber: row.revision_number, title: row.title, summary: row.summary, category: row.category, body: row.body,
    changeNote: row.change_note, createdBy: row.created_by, createdAt: row.created_at, updatedBy: row.updated_by, updatedAt: row.updated_at,
    publishedBy: row.published_by, publishedAt: row.published_at, restoredFromRevisionId: row.restored_from_revision_id,
  };
}

/** A page of the articles this member may see; archived ones only when `status` asks for them. */
export async function listKnowledgeArticles(db: Db, input: {
  organizationId: string; query?: string; status?: KnowledgeArticleStatus | ''; category?: string; page?: number; pageSize?: number;
}): Promise<KnowledgeArticlePage> {
  const pageSize = input.pageSize ?? KNOWLEDGE_PAGE_SIZE;
  const read = async (page: number) => {
    const { data, error } = await db.rpc('knowledge_article_page', {
      p_organization_id: input.organizationId, p_query: input.query?.trim() ?? '', p_status: input.status ?? '',
      p_category: input.category?.trim() ?? '', p_limit: pageSize, p_offset: (page - 1) * pageSize,
    });
    if (error) throw fromDatabaseError(error, 'knowledge.list_failed');
    return data as { total: number; rows: KnowledgeArticleRow[]; categories: string[] };
  };
  let page = Math.max(1, input.page ?? 1);
  let result = await read(page);
  const last = Math.max(1, Math.ceil(result.total / pageSize));
  // A page past the end reads the last page there is.
  if (page > last) { page = last; result = await read(page); }
  return { rows: result.rows, total: result.total, page, pageSize, categories: result.categories };
}

/**
 * One article as this member may see it. A reader gets the published revision and no draft; a
 * writer gets both. Not found when row-level security hides it, so a guessed id says nothing.
 */
export async function readKnowledgeArticle(db: Db, organizationId: string, articleId: string): Promise<KnowledgeArticle | null> {
  if (!isUuid(articleId)) return null;
  const { data, error } = await db.from('knowledge_articles')
    .select('id, organization_id, status, version, created_by, created_at, updated_by, updated_at, archived_at, draft_revision_id, published_revision_id')
    .eq('organization_id', organizationId).eq('id', articleId).maybeSingle();
  if (error) throw fromDatabaseError(error, 'knowledge.read_failed');
  if (!data) return null;
  const ids = [data.draft_revision_id, data.published_revision_id].filter((id): id is string => Boolean(id));
  const revisions = ids.length ? await revisionsById(db, organizationId, ids) : new Map<string, KnowledgeRevision>();
  return {
    id: data.id, organizationId: data.organization_id, status: data.status as KnowledgeArticleStatus, version: data.version,
    createdBy: data.created_by, createdAt: data.created_at, updatedBy: data.updated_by, updatedAt: data.updated_at, archivedAt: data.archived_at,
    draft: data.draft_revision_id ? revisions.get(data.draft_revision_id) ?? null : null,
    published: data.published_revision_id ? revisions.get(data.published_revision_id) ?? null : null,
  };
}

async function revisionsById(db: Db, organizationId: string, ids: string[]): Promise<Map<string, KnowledgeRevision>> {
  const { data, error } = await db.from('knowledge_article_revisions').select(REVISION_COLUMNS).eq('organization_id', organizationId).in('id', ids);
  if (error) throw fromDatabaseError(error, 'knowledge.read_failed');
  return new Map((data ?? []).map((row) => [row.id, revision(row)]));
}

/** Every revision of an article, newest first. Row-level security returns them only to a writer. */
export async function listKnowledgeRevisions(db: Db, organizationId: string, articleId: string): Promise<KnowledgeRevision[]> {
  if (!isUuid(articleId)) return [];
  const { data, error } = await db.from('knowledge_article_revisions').select(REVISION_COLUMNS)
    .eq('organization_id', organizationId).eq('article_id', articleId).order('revision_number', { ascending: false });
  if (error) throw fromDatabaseError(error, 'knowledge.history_failed');
  return (data ?? []).map(revision);
}

/** Names for the people who wrote or changed articles: members by their display name, anyone else as a former member. */
export async function knowledgeAuthorNames(db: Db, organizationId: string, userIds: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(userIds)].filter(Boolean);
  if (!wanted.length) return new Map();
  const [{ data }, names] = await Promise.all([
    db.from('memberships').select('id, user_id').eq('organization_id', organizationId).in('user_id', wanted),
    memberDisplayNames(db, organizationId).catch(() => new Map<string, string>()),
  ]);
  const byUser = new Map((data ?? []).map((row) => [row.user_id, names.get(row.id)]));
  return new Map(wanted.map((id) => [id, byUser.get(id) ?? 'A former member']));
}

export async function createKnowledgeArticle(db: Db, organizationId: string, text: KnowledgeArticleText): Promise<{ articleId: string; version: number }> {
  await requireActor(db);
  const { data, error } = await db.rpc('create_knowledge_article', {
    p_organization_id: organizationId, p_title: text.title, p_summary: text.summary, p_category: text.category, p_body: text.body,
  });
  if (error) throw refusal(error, 'knowledge.create_failed', 'Your role cannot write knowledge articles.');
  const row = (data ?? [])[0];
  if (!row) throw new DomainError('The article could not be created.', 'knowledge.create_failed');
  return { articleId: row.article_id, version: row.version };
}

export async function saveKnowledgeDraft(db: Db, organizationId: string, articleId: string, expectedVersion: number, text: KnowledgeArticleText): Promise<number> {
  await requireActor(db);
  const { data, error } = await db.rpc('save_knowledge_article_draft', {
    p_organization_id: organizationId, p_article_id: articleId, p_expected_version: expectedVersion,
    p_title: text.title, p_summary: text.summary, p_category: text.category, p_body: text.body, p_change_note: text.changeNote ?? '',
  });
  if (error) throw refusal(error, 'knowledge.save_failed', 'Your role cannot write knowledge articles.');
  return data as number;
}

type VersionedCommand = 'publish_knowledge_article' | 'discard_knowledge_article_draft' | 'archive_knowledge_article' | 'unarchive_knowledge_article';
const FORBIDDEN: Record<VersionedCommand, string> = {
  publish_knowledge_article: 'Your role cannot publish knowledge articles.',
  discard_knowledge_article_draft: 'Your role cannot write knowledge articles.',
  archive_knowledge_article: 'Your role cannot archive knowledge articles.',
  unarchive_knowledge_article: 'Your role cannot restore knowledge articles.',
};

export async function changeKnowledgeArticle(db: Db, command: VersionedCommand, organizationId: string, articleId: string, expectedVersion: number): Promise<number> {
  await requireActor(db);
  const { data, error } = await db.rpc(command, { p_organization_id: organizationId, p_article_id: articleId, p_expected_version: expectedVersion });
  if (error) throw refusal(error, `knowledge.${command}_failed`, FORBIDDEN[command]);
  return data as number;
}

export async function restoreKnowledgeRevision(db: Db, organizationId: string, articleId: string, revisionId: string, expectedVersion: number): Promise<number> {
  await requireActor(db);
  const { data, error } = await db.rpc('restore_knowledge_article_revision', {
    p_organization_id: organizationId, p_article_id: articleId, p_revision_id: revisionId, p_expected_version: expectedVersion,
  });
  if (error) throw refusal(error, 'knowledge.restore_failed', 'Your role cannot write knowledge articles.');
  return data as number;
}

/** The caller branches on `knowledge.stale` to keep what was typed and say why. */
function refusal(error: NonNullable<DatabaseErrorLike>, code: string, forbidden: string): DomainError {
  if (error.code === '42501') return new DomainError(forbidden, 'knowledge.forbidden');
  if (error.code === '40001') return new DomainError(error.message ?? 'Someone else changed this article.', 'knowledge.stale');
  return fromDatabaseError(error, code);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
