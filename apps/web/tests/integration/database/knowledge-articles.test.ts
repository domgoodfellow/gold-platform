import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { asPlatformStaff, foundBusiness } from '@/tests/support/founding';
import { createRole } from '@/lib/domain/tenancy/roles';
import { addMember, changeMembershipStatus } from '@/lib/domain/tenancy/members';
import {
  changeKnowledgeArticle,
  createKnowledgeArticle,
  listKnowledgeArticles,
  listKnowledgeRevisions,
  readKnowledgeArticle,
  restoreKnowledgeRevision,
  saveKnowledgeDraft,
} from '@/lib/domain/knowledge/articles';
import type { Database } from '@/lib/db/types';

/**
 * Organization Knowledge articles (ADR-069) under real row-level security: drafts stay with
 * writers, published revisions never change, every change names the version it was based on,
 * and nothing crosses an organization, reaches a signed-out visitor, platform staff or an AI agent.
 */
const url = process.env.SUPABASE_URL!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type Account = { db: SupabaseClient<Database>; email: string; id: string };
async function account(label: string): Promise<Account> {
  const email = `knowledge-${label}-${randomUUID()}@example.test`, password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (user.error) throw user.error;
  const db = createClient<Database>(url, process.env.SUPABASE_ANON_KEY!, options);
  const login = await db.auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  return { db, email, id: user.data.user.id };
}

const text = (title: string, body = `## Steps\n\n1. First step of ${title}.\n2. Second step.`) => ({ title, summary: `${title} summary`, category: 'Operations', body });

describe('organization Knowledge articles under real authority', () => {
  let pg: Client;
  let owner: Account, writer: Account, reader: Account, nobody: Account, outsider: Account;
  let org: string, otherOrg: string;

  beforeAll(async () => {
    pg = new Client(process.env.SUPABASE_DB_URL); await pg.connect();
    [owner, writer, reader, nobody, outsider] = await Promise.all(['owner', 'writer', 'reader', 'nobody', 'outsider'].map(account));
    org = await foundBusiness({ ownerEmail: owner.email, name: 'Knowledge test business', currency: 'CAD', timezone: 'America/Toronto' });
    otherOrg = await foundBusiness({ ownerEmail: outsider.email, name: 'Other knowledge business', currency: 'CAD' });
    const writerRole = await createRole(owner.db, { organizationId: org, name: 'Handbook writer', capabilities: ['knowledge.read', 'knowledge.edit'] });
    const readerRole = await createRole(owner.db, { organizationId: org, name: 'Handbook reader', capabilities: ['knowledge.read'] });
    const noneRole = await createRole(owner.db, { organizationId: org, name: 'No handbook', capabilities: ['customer.read'] });
    await addMember(owner.db, { organizationId: org, email: writer.email, roleId: writerRole });
    await addMember(owner.db, { organizationId: org, email: reader.email, roleId: readerRole });
    await addMember(owner.db, { organizationId: org, email: nobody.email, roleId: noneRole });
  });
  afterAll(async () => { await pg?.end(); });

  it('gives the founding role all three knowledge permissions', async () => {
    const { rows } = await pg.query(
      'select r.capabilities from public.roles r join public.memberships m on m.role_id = r.id where m.organization_id = $1 and m.user_id = $2', [org, owner.id]);
    expect(rows[0].capabilities).toEqual(expect.arrayContaining(['knowledge.read', 'knowledge.edit', 'knowledge.publish']));
  });

  it('keeps a draft from readers, publishes revision one, and keeps it while a new draft is written', async () => {
    const { articleId, version } = await createKnowledgeArticle(writer.db, org, text('Customer onboarding procedure'));
    expect(version).toBe(1);

    // A draft is a writer's alone.
    expect(await readKnowledgeArticle(reader.db, org, articleId)).toBeNull();
    expect((await listKnowledgeArticles(reader.db, { organizationId: org })).rows.map((row) => row.id)).not.toContain(articleId);
    expect(await listKnowledgeRevisions(reader.db, org, articleId)).toEqual([]);
    const draft = await readKnowledgeArticle(writer.db, org, articleId);
    expect(draft).toMatchObject({ status: 'draft', published: null, draft: { revisionNumber: 1, title: 'Customer onboarding procedure' } });

    // A writer without publish cannot publish; the owner can.
    await expect(changeKnowledgeArticle(writer.db, 'publish_knowledge_article', org, articleId, 1)).rejects.toMatchObject({ code: 'knowledge.forbidden' });
    const v2 = await saveKnowledgeDraft(writer.db, org, articleId, 1, text('Customer onboarding procedure', '## Steps\n\n1. Revision one body.'));
    const v3 = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, v2);
    const one = await readKnowledgeArticle(reader.db, org, articleId);
    expect(one).toMatchObject({ status: 'published', draft: null, published: { revisionNumber: 1, body: '## Steps\n\n1. Revision one body.' } });

    // Editing starts a draft (revision two); readers still read revision one.
    const v4 = await saveKnowledgeDraft(writer.db, org, articleId, v3, { ...text('Customer onboarding procedure', '## Steps\n\n1. Revision two body.'), changeNote: 'Clearer steps' });
    expect((await readKnowledgeArticle(reader.db, org, articleId))?.published?.body).toBe('## Steps\n\n1. Revision one body.');
    expect((await readKnowledgeArticle(reader.db, org, articleId))?.draft).toBeNull();
    const withDraft = await readKnowledgeArticle(writer.db, org, articleId);
    expect(withDraft).toMatchObject({ status: 'published', draft: { revisionNumber: 2, changeNote: 'Clearer steps' }, published: { revisionNumber: 1 } });
    // The reader is shown the published revision only, never a draft id.
    const draftId = withDraft!.draft!.id;
    expect((await reader.db.from('knowledge_article_revisions').select('id').eq('id', draftId)).data).toEqual([]);

    // Publishing revision two; history keeps both, newest first.
    const v5 = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, v4);
    expect((await readKnowledgeArticle(reader.db, org, articleId))?.published?.body).toBe('## Steps\n\n1. Revision two body.');
    const history = await listKnowledgeRevisions(writer.db, org, articleId);
    expect(history.map((item) => [item.revisionNumber, Boolean(item.publishedAt)])).toEqual([[2, true], [1, true]]);
    expect((await reader.db.from('knowledge_article_revisions').select('id').eq('article_id', articleId)).data?.map((row) => row.id)).toEqual([history[0].id]);

    // Restoring revision one makes a new draft (three) with its text; one and two are untouched.
    const v6 = await restoreKnowledgeRevision(writer.db, org, articleId, history[1].id, v5);
    const restored = await readKnowledgeArticle(writer.db, org, articleId);
    expect(restored).toMatchObject({ draft: { revisionNumber: 3, body: '## Steps\n\n1. Revision one body.', restoredFromRevisionId: history[1].id, changeNote: 'Restored from revision 1' }, published: { revisionNumber: 2 } });
    const after = await listKnowledgeRevisions(writer.db, org, articleId);
    expect(after.find((item) => item.revisionNumber === 1)).toEqual(history[1]);
    expect(after.find((item) => item.revisionNumber === 2)).toEqual(history[0]);

    // A save based on an older version is refused, and nothing it carried is written.
    await expect(saveKnowledgeDraft(writer.db, org, articleId, v5, text('Overwrite', 'Lost work'))).rejects.toMatchObject({ code: 'knowledge.stale' });
    expect((await readKnowledgeArticle(writer.db, org, articleId))?.draft?.title).toBe('Customer onboarding procedure');

    // Discarding the draft leaves the published revision as it was.
    await changeKnowledgeArticle(writer.db, 'discard_knowledge_article_draft', org, articleId, v6);
    expect(await readKnowledgeArticle(writer.db, org, articleId)).toMatchObject({ draft: null, published: { revisionNumber: 2 } });

    const events = (await pg.query("select action from public.events where entity_type = 'knowledge_article' and entity_id = $1 order by occurred_at, id", [articleId])).rows.map((row) => row.action);
    expect(events).toEqual(expect.arrayContaining(['knowledge_article.created', 'knowledge_article.published', 'knowledge_article.draft_started', 'knowledge_article.revision_restored', 'knowledge_article.draft_discarded']));
  });

  it('never changes a published revision, even for the database owner, and refuses direct writes', async () => {
    const { articleId, version } = await createKnowledgeArticle(owner.db, org, text('Service implementation checklist'));
    await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, version);
    const published = (await readKnowledgeArticle(owner.db, org, articleId))!.published!;
    await expect(pg.query('update public.knowledge_article_revisions set body = $2 where id = $1', [published.id, 'rewritten'])).rejects.toThrow(/cannot be changed/);
    await expect(pg.query('delete from public.knowledge_article_revisions where id = $1', [published.id])).rejects.toThrow(/kept/);

    // Signed-in members read through row-level security and write only through the functions.
    const update = await owner.db.from('knowledge_article_revisions').update({ body: 'rewritten' }).eq('id', published.id).select();
    expect(update.error ?? update.data?.length === 0).toBeTruthy();
    const insert = await owner.db.from('knowledge_articles').insert({ organization_id: org, created_by: owner.id, updated_by: owner.id } as never);
    expect(insert.error).not.toBeNull();
    expect((await readKnowledgeArticle(owner.db, org, articleId))?.published?.body).toBe(published.body);
  });

  it('archives an article out of discovery, keeps it for writers, and restores it', async () => {
    const { articleId, version } = await createKnowledgeArticle(owner.db, org, text('Customer handover procedure'));
    const v2 = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, version);
    await expect(changeKnowledgeArticle(writer.db, 'archive_knowledge_article', org, articleId, v2)).rejects.toMatchObject({ code: 'knowledge.forbidden' });
    const v3 = await changeKnowledgeArticle(owner.db, 'archive_knowledge_article', org, articleId, v2);

    expect(await readKnowledgeArticle(reader.db, org, articleId)).toBeNull();
    expect((await listKnowledgeArticles(owner.db, { organizationId: org })).rows.map((row) => row.id)).not.toContain(articleId);
    expect((await listKnowledgeArticles(owner.db, { organizationId: org, status: 'archived' })).rows.map((row) => row.id)).toEqual([articleId]);
    await expect(saveKnowledgeDraft(owner.db, org, articleId, v3, text('Edited while archived'))).rejects.toThrow(/archived/);

    await changeKnowledgeArticle(owner.db, 'unarchive_knowledge_article', org, articleId, v3);
    expect(await readKnowledgeArticle(reader.db, org, articleId)).toMatchObject({ status: 'published' });
  });

  it('lets a writer without knowledge.publish edit, but never publish, archive or restore from archive, by any write path', async () => {
    // The writer's role holds knowledge.read and knowledge.edit only. Publishing, archiving and
    // restoring from archive are refused by `app.knowledge_article_for_change`, which every one of
    // those functions calls with 'knowledge.publish'.
    const { articleId, version } = await createKnowledgeArticle(writer.db, org, text('Supplier returns procedure'));
    const state = async () => (await pg.query<{ status: string; version: number; published_revision_id: string | null; draft_revision_id: string | null; archived_at: Date | null }>(
      'select status, version, published_revision_id, draft_revision_id, archived_at from public.knowledge_articles where id = $1', [articleId])).rows[0];
    const events = async () => Number((await pg.query('select count(*) from public.events where entity_type = $1 and entity_id = $2', ['knowledge_article', articleId])).rows[0].count);
    const revisions = async () => (await pg.query('select id, published_at from public.knowledge_article_revisions where article_id = $1 order by revision_number', [articleId])).rows;
    const refusedEverywhere = async (command: 'publish_knowledge_article' | 'archive_knowledge_article' | 'unarchive_knowledge_article', expected: number) => {
      const before = { article: await state(), events: await events(), revisions: await revisions() };
      // Through the application's own command…
      await expect(changeKnowledgeArticle(writer.db, command, org, articleId, expected)).rejects.toMatchObject({ code: 'knowledge.forbidden' });
      // …and calling the database function directly, as any signed-in client can.
      const direct = await writer.db.rpc(command, { p_organization_id: org, p_article_id: articleId, p_expected_version: expected });
      expect(direct.error?.code).toBe('42501');
      expect({ article: await state(), events: await events(), revisions: await revisions() }).toEqual(before);
    };

    // A draft the writer may save, but not publish.
    const v2 = await saveKnowledgeDraft(writer.db, org, articleId, version, text('Supplier returns procedure', '1. Check the packing slip.'));
    await refusedEverywhere('publish_knowledge_article', v2);
    // A published article the writer may draft against, but not archive.
    const v3 = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, v2);
    const v4 = await saveKnowledgeDraft(writer.db, org, articleId, v3, text('Supplier returns procedure', '1. Check the packing slip twice.'));
    await refusedEverywhere('publish_knowledge_article', v4);
    await refusedEverywhere('archive_knowledge_article', v4);
    // An archived article the writer cannot bring back.
    const v5 = await changeKnowledgeArticle(owner.db, 'archive_knowledge_article', org, articleId, v4);
    await refusedEverywhere('unarchive_knowledge_article', v5);

    // The tables are no way round: a writer has select only, so no row changes.
    const archived = await state();
    const publishedId = archived.published_revision_id!;
    const draftId = archived.draft_revision_id!;
    const updates = [
      await writer.db.from('knowledge_articles').update({ status: 'published', archived_at: null } as never).eq('id', articleId).select(),
      await writer.db.from('knowledge_articles').update({ published_revision_id: draftId } as never).eq('id', articleId).select(),
      await writer.db.from('knowledge_article_revisions').update({ published_at: new Date().toISOString(), published_by: writer.id } as never).eq('id', draftId).select(),
    ];
    for (const update of updates) expect(update.error ?? (update.data?.length === 0 ? 'nothing' : null)).toBeTruthy();
    const insert = await writer.db.from('knowledge_article_revisions').insert({ organization_id: org, article_id: articleId, revision_number: 99, title: 'Forged', created_by: writer.id, updated_by: writer.id, published_at: new Date().toISOString(), published_by: writer.id } as never);
    expect(insert.error).not.toBeNull();
    expect(await state()).toEqual(archived);
    expect((await revisions()).map((row) => [row.id, Boolean(row.published_at)])).toEqual([[publishedId, true], [draftId, false]]);

    // What the writer may do still works once the article is back: edit, restore a revision into the draft, discard.
    const v6 = await changeKnowledgeArticle(owner.db, 'unarchive_knowledge_article', org, articleId, v5);
    const v7 = await restoreKnowledgeRevision(writer.db, org, articleId, publishedId, v6);
    await changeKnowledgeArticle(writer.db, 'discard_knowledge_article_draft', org, articleId, v7);
    expect(await state()).toMatchObject({ status: 'published', published_revision_id: publishedId, draft_revision_id: null });
  });

  it('lists a page under the reader’s own permissions, with search over the text and categories', async () => {
    const titles = ['Handling support escalation', 'Reviewing a requested change'];
    for (const title of titles) {
      const { articleId, version } = await createKnowledgeArticle(owner.db, org, { ...text(title, `## When\n\nUse this when a 100% refund_or_credit is asked for in ${title}.`), category: 'Support' });
      await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, version);
    }
    await createKnowledgeArticle(owner.db, org, text('Unpublished pricing notes', 'Internal pricing draft.'));

    const all = await listKnowledgeArticles(reader.db, { organizationId: org });
    expect(all.rows.map((row) => row.title)).not.toContain('Unpublished pricing notes');
    expect((await listKnowledgeArticles(owner.db, { organizationId: org })).rows.map((row) => row.title)).toContain('Unpublished pricing notes');
    expect((await listKnowledgeArticles(reader.db, { organizationId: org, query: 'pricing' })).total).toBe(0);
    expect((await listKnowledgeArticles(reader.db, { organizationId: org, query: 'escalation' })).rows.map((row) => row.title)).toEqual(['Handling support escalation']);
    // % and _ are text, not wildcards.
    expect((await listKnowledgeArticles(reader.db, { organizationId: org, query: '100% refund_or' })).total).toBe(2);
    expect((await listKnowledgeArticles(reader.db, { organizationId: org, query: '%' })).total).toBe(2);
    expect((await listKnowledgeArticles(reader.db, { organizationId: org, category: 'support' })).total).toBe(2);
    expect(all.categories).toEqual(expect.arrayContaining(['Operations', 'Support']));
    expect(all.categories).not.toContain('');

    const paged = await listKnowledgeArticles(reader.db, { organizationId: org, pageSize: 1, page: 99 });
    expect(paged.page).toBe(paged.total);
    expect(paged.rows).toHaveLength(1);
  });

  it('shows nothing to a member whose role has no knowledge permission', async () => {
    expect((await listKnowledgeArticles(nobody.db, { organizationId: org })).total).toBe(0);
    expect((await nobody.db.from('knowledge_articles').select('id').eq('organization_id', org)).data).toEqual([]);
    expect((await nobody.db.from('knowledge_article_revisions').select('id').eq('organization_id', org)).data).toEqual([]);
    await expect(createKnowledgeArticle(nobody.db, org, text('Not allowed'))).rejects.toMatchObject({ code: 'knowledge.forbidden' });
    await expect(createKnowledgeArticle(reader.db, org, text('Not allowed either'))).rejects.toMatchObject({ code: 'knowledge.forbidden' });
  });

  it('keeps each organization’s articles, drafts and revisions to itself', async () => {
    const { articleId, version } = await createKnowledgeArticle(owner.db, org, text('Private procedure'));
    const v2 = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, version);
    const revisionId = (await readKnowledgeArticle(owner.db, org, articleId))!.published!.id;

    // The outsider owns another business with every permission there, and sees nothing here.
    expect(await readKnowledgeArticle(outsider.db, org, articleId)).toBeNull();
    expect((await outsider.db.from('knowledge_article_revisions').select('id').eq('id', revisionId)).data).toEqual([]);
    expect((await listKnowledgeArticles(outsider.db, { organizationId: org })).total).toBe(0);
    await expect(saveKnowledgeDraft(outsider.db, org, articleId, v2, text('Taken over'))).rejects.toMatchObject({ code: 'knowledge.forbidden' });
    // Nor through their own business: the article and revision ids mean nothing there.
    await expect(saveKnowledgeDraft(outsider.db, otherOrg, articleId, v2, text('Taken over'))).rejects.toThrow(/could not be found/);
    const own = await createKnowledgeArticle(outsider.db, otherOrg, text('Their own'));
    await expect(restoreKnowledgeRevision(outsider.db, otherOrg, own.articleId, revisionId, own.version)).rejects.toThrow(/could not be found/);
    // And a revision can never name another organization's article.
    await expect(pg.query(
      "insert into public.knowledge_article_revisions (organization_id, article_id, revision_number, title, created_by, updated_by) values ($1, $2, 9, 'x', $3, $3)",
      [otherOrg, articleId, outsider.id])).rejects.toThrow(/foreign key/);
  });

  it('gives platform staff, signed-out visitors and AI agents no way in', async () => {
    const { articleId, version } = await createKnowledgeArticle(owner.db, org, text('Staff must not read'));
    await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, version);

    const staff = await asPlatformStaff();
    expect((await staff.from('knowledge_articles').select('id').eq('organization_id', org)).data ?? []).toEqual([]);
    expect((await staff.from('knowledge_article_revisions').select('id').eq('organization_id', org)).data ?? []).toEqual([]);

    const anon = createClient<Database>(url, process.env.SUPABASE_ANON_KEY!, options);
    const anonRead = await anon.from('knowledge_articles').select('id').eq('organization_id', org);
    expect(anonRead.error ?? (anonRead.data?.length === 0 ? 'empty' : null)).toBeTruthy();
    expect((await anon.rpc('knowledge_article_page', { p_organization_id: org })).error).not.toBeNull();
    expect((await anon.rpc('create_knowledge_article', { p_organization_id: org, p_title: 'x' })).error).not.toBeNull();

    // Agents answer from published websites only: nothing refers to an article except its own revisions.
    const references = (await pg.query(`
      select conrelid::regclass::text as table_name from pg_constraint
       where contype = 'f' and confrelid in ('public.knowledge_articles'::regclass, 'public.knowledge_article_revisions'::regclass)`)).rows.map((row) => row.table_name);
    expect([...new Set(references)].sort()).toEqual(['knowledge_article_revisions', 'knowledge_articles']);
    const agentKnowledge = (await pg.query(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'ai_assistant_knowledge_sources' and column_name like '%site%'")).rows;
    expect(agentKnowledge.map((row) => row.column_name)).toContain('public_site_id');
  });

  it('walks the whole lifecycle in order, and a reader only ever meets the published revision', async () => {
    const title = 'Procédure de clôture d’un projet';
    const body = (n: number, secret: string) => `## Étapes\n\n1. Version ${n}.\n2. ${secret}`;
    const { articleId, version: v1 } = await createKnowledgeArticle(writer.db, org, { ...text(title), body: body(1, 'first draft words') });
    const v2 = await saveKnowledgeDraft(writer.db, org, articleId, v1, { ...text(title), body: body(1, 'publishedonewords') });
    const v3 = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, v2);
    // Edit the published article: unpublished draft changes.
    const v4 = await saveKnowledgeDraft(writer.db, org, articleId, v3, { ...text(title), body: body(2, 'zebradraftonly') });

    const seen = await readKnowledgeArticle(reader.db, org, articleId);
    expect(seen).toMatchObject({ draft: null, published: { revisionNumber: 1, body: body(1, 'publishedonewords') } });
    expect(JSON.stringify(seen)).not.toContain('zebradraftonly');
    expect((await listKnowledgeArticles(reader.db, { organizationId: org, query: 'zebradraftonly' })).total).toBe(0);
    expect((await listKnowledgeArticles(reader.db, { organizationId: org, query: 'publishedonewords' })).total).toBe(1);
    // The page read a reader's browser receives carries no draft text either.
    const page = await reader.db.rpc('knowledge_article_page', { p_organization_id: org, p_query: 'clôture' });
    expect(JSON.stringify(page.data)).not.toContain('zebradraftonly');
    expect((await reader.db.from('knowledge_article_revisions').select('body').eq('article_id', articleId)).data).toEqual([{ body: body(1, 'publishedonewords') }]);
    // The writer's own search finds the draft text.
    expect((await listKnowledgeArticles(writer.db, { organizationId: org, query: 'zebradraftonly' })).total).toBe(1);

    // Publish version two: readers receive it.
    const v5 = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, v4);
    expect((await readKnowledgeArticle(reader.db, org, articleId))?.published).toMatchObject({ revisionNumber: 2, body: body(2, 'zebradraftonly') });
    expect((await listKnowledgeArticles(reader.db, { organizationId: org, query: 'publishedonewords' })).total).toBe(0);

    // Restore version one as a draft; version two stays published.
    const before = await listKnowledgeRevisions(writer.db, org, articleId);
    const one = before.find((item) => item.revisionNumber === 1)!;
    const v6 = await restoreKnowledgeRevision(writer.db, org, articleId, one.id, v5);
    expect((await readKnowledgeArticle(reader.db, org, articleId))?.published).toMatchObject({ revisionNumber: 2 });
    // Publishing the restored text makes it revision three, not revision one again.
    const v7 = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, v6);
    expect((await readKnowledgeArticle(reader.db, org, articleId))?.published).toMatchObject({ revisionNumber: 3, body: body(1, 'publishedonewords'), restoredFromRevisionId: one.id });
    const history = await listKnowledgeRevisions(writer.db, org, articleId);
    expect(history.map((item) => [item.revisionNumber, Boolean(item.publishedAt)])).toEqual([[3, true], [2, true], [1, true]]);
    for (const earlier of before) expect(history.find((item) => item.id === earlier.id)).toEqual(earlier);

    // Archive: gone from readers' discovery and direct reads, kept for writers.
    await changeKnowledgeArticle(owner.db, 'archive_knowledge_article', org, articleId, v7);
    expect(await readKnowledgeArticle(reader.db, org, articleId)).toBeNull();
    expect((await listKnowledgeArticles(reader.db, { organizationId: org, query: 'clôture' })).total).toBe(0);
    expect((await reader.db.from('knowledge_article_revisions').select('id').eq('article_id', articleId)).data).toEqual([]);
    expect(await readKnowledgeArticle(writer.db, org, articleId)).toMatchObject({ status: 'archived' });
    expect(await listKnowledgeRevisions(writer.db, org, articleId)).toHaveLength(3);
  });

  it('refuses a stale write from a second session for every kind of change, and writes nothing from it', async () => {
    const { articleId, version } = await createKnowledgeArticle(owner.db, org, text('Two editors'));
    const published = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, version);
    // Both sessions opened the article at `published`. The writer saves first.
    const writerSaved = await saveKnowledgeDraft(writer.db, org, articleId, published, { ...text('Two editors'), body: 'Writer text' });
    await expect(saveKnowledgeDraft(owner.db, org, articleId, published, { ...text('Two editors'), body: 'Owner text' })).rejects.toMatchObject({ code: 'knowledge.stale' });
    await expect(changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, published)).rejects.toMatchObject({ code: 'knowledge.stale' });
    await expect(changeKnowledgeArticle(owner.db, 'discard_knowledge_article_draft', org, articleId, published)).rejects.toMatchObject({ code: 'knowledge.stale' });
    await expect(changeKnowledgeArticle(owner.db, 'archive_knowledge_article', org, articleId, published)).rejects.toMatchObject({ code: 'knowledge.stale' });
    const revisionOne = (await listKnowledgeRevisions(owner.db, org, articleId))[1];
    await expect(restoreKnowledgeRevision(owner.db, org, articleId, revisionOne.id, published)).rejects.toMatchObject({ code: 'knowledge.stale' });
    expect(await readKnowledgeArticle(owner.db, org, articleId)).toMatchObject({ version: writerSaved, status: 'published', draft: { body: 'Writer text' }, published: { revisionNumber: 1 } });
    // Saving at the same moment: one wins, the other is told.
    const results = await Promise.allSettled([
      saveKnowledgeDraft(writer.db, org, articleId, writerSaved, { ...text('Two editors'), body: 'A' }),
      saveKnowledgeDraft(owner.db, org, articleId, writerSaved, { ...text('Two editors'), body: 'B' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'knowledge.stale' } });
  });

  it('lets a read-only member change nothing, through the functions or the tables', async () => {
    const { articleId, version } = await createKnowledgeArticle(owner.db, org, text('Read-only check'));
    const v2 = await changeKnowledgeArticle(owner.db, 'publish_knowledge_article', org, articleId, version);
    const revisionId = (await readKnowledgeArticle(owner.db, org, articleId))!.published!.id;
    await expect(saveKnowledgeDraft(reader.db, org, articleId, v2, text('Changed'))).rejects.toMatchObject({ code: 'knowledge.forbidden' });
    for (const command of ['publish_knowledge_article', 'discard_knowledge_article_draft', 'archive_knowledge_article', 'unarchive_knowledge_article'] as const) {
      await expect(changeKnowledgeArticle(reader.db, command, org, articleId, v2)).rejects.toMatchObject({ code: 'knowledge.forbidden' });
    }
    await expect(restoreKnowledgeRevision(reader.db, org, articleId, revisionId, v2)).rejects.toMatchObject({ code: 'knowledge.forbidden' });
    const update = await reader.db.from('knowledge_articles').update({ status: 'archived' } as never).eq('id', articleId).select();
    expect(update.error ?? (update.data?.length === 0 ? 'nothing' : null)).toBeTruthy();
    const remove = await reader.db.from('knowledge_article_revisions').delete().eq('id', revisionId).select();
    expect(remove.error ?? (remove.data?.length === 0 ? 'nothing' : null)).toBeTruthy();
    expect(await readKnowledgeArticle(owner.db, org, articleId)).toMatchObject({ version: v2, status: 'published' });
  });

  it('takes everything away from a member whose access is suspended or removed', async () => {
    const leaver = await account('leaver');
    const role = await createRole(owner.db, { organizationId: org, name: `Leaving writer ${randomUUID().slice(0, 6)}`, capabilities: ['knowledge.read', 'knowledge.edit'] });
    const membershipId = await addMember(owner.db, { organizationId: org, email: leaver.email, roleId: role });
    const { articleId, version } = await createKnowledgeArticle(leaver.db, org, text('Written before leaving'));
    expect(await readKnowledgeArticle(leaver.db, org, articleId)).not.toBeNull();

    await changeMembershipStatus(owner.db, { membershipId, status: 'suspended' });
    expect(await readKnowledgeArticle(leaver.db, org, articleId)).toBeNull();
    expect((await leaver.db.from('knowledge_article_revisions').select('id').eq('organization_id', org)).data).toEqual([]);
    await expect(saveKnowledgeDraft(leaver.db, org, articleId, version, text('After suspension'))).rejects.toMatchObject({ code: 'knowledge.forbidden' });

    await changeMembershipStatus(owner.db, { membershipId, status: 'removed' });
    expect((await listKnowledgeArticles(leaver.db, { organizationId: org })).total).toBe(0);
    await expect(createKnowledgeArticle(leaver.db, org, text('After removal'))).rejects.toMatchObject({ code: 'knowledge.forbidden' });
    // Their draft stays with the business, under the name history keeps.
    expect(await readKnowledgeArticle(owner.db, org, articleId)).toMatchObject({ draft: { title: 'Written before leaving' } });
  });

  it('grants signed-out visitors nothing on the tables or the functions', async () => {
    const tables = (await pg.query(`
      select table_name, privilege_type from information_schema.role_table_grants
       where grantee = 'anon' and table_schema = 'public' and table_name in ('knowledge_articles', 'knowledge_article_revisions')`)).rows;
    expect(tables).toEqual([]);
    const functions = (await pg.query(`
      select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname like '%knowledge_article%' and has_function_privilege('anon', p.oid, 'execute')`)).rows;
    expect(functions).toEqual([]);
  });

  it('runs a service operator’s handbook on the same feature every organization has', async () => {
    const operator = await account('handbook');
    const handbook = await foundBusiness({ ownerEmail: operator.email, name: 'Example service operator', currency: 'CAD' });
    const procedures = [
      ['Customer onboarding procedure', '## Before the first call\n\n1. Confirm the signed scope.\n2. Create the customer in CRM.\n3. Book the kickoff.'],
      ['Service implementation checklist', '## Checklist\n\n- Business profile complete\n- Numbers assigned\n- Website published'],
      ['Customer handover procedure', '## Handover\n\n1. Walk the owner through each workspace.\n2. Record open questions.'],
      ['Handling support escalation', '## When to escalate\n\nEscalate when a customer cannot place or receive calls.'],
      ['Reviewing a requested change', '## Review\n\n1. Restate the request.\n2. Estimate the work.\n3. Confirm before starting.'],
    ] as const;
    for (const [title, body] of procedures) {
      const { articleId, version } = await createKnowledgeArticle(operator.db, handbook, { title, summary: '', category: 'Delivery', body });
      await changeKnowledgeArticle(operator.db, 'publish_knowledge_article', handbook, articleId, version);
    }
    const listed = await listKnowledgeArticles(operator.db, { organizationId: handbook });
    expect(listed.rows.map((row) => row.title).sort()).toEqual(procedures.map(([title]) => title).sort());
    expect((await listKnowledgeArticles(operator.db, { organizationId: handbook, query: 'kickoff' })).rows.map((row) => row.title)).toEqual(['Customer onboarding procedure']);
    // Another business sees none of it, and nothing in the schema names any organization.
    expect((await listKnowledgeArticles(owner.db, { organizationId: handbook })).total).toBe(0);
    const definitions = (await pg.query(`
      select string_agg(pg_get_functiondef(p.oid), ' ') as source from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'app') and (p.proname like '%knowledge_article%' or p.proname = 'record_knowledge_event')`)).rows[0].source as string;
    expect(definitions).not.toMatch(/operating_organization_id|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });
});
