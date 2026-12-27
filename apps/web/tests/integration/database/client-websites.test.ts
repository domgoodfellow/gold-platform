import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { beforeAll, describe, expect, it } from 'vitest';
import { createContact } from '@/lib/domain/contacts/contacts';
import { DomainError } from '@/lib/domain/errors';
import {
  answerShare, createShare, createSiteDraft, createWebsite, handOverWebsite, listClientWebsites, pointShare, publishSiteRevision, revokeShare,
  saveClientDetails, sharedSite, siteEditorState, sitePreview, submitSiteRevision, updateSiteDraft,
} from '@/lib/domain/public-site/public-site';
import { addMember } from '@/lib/domain/tenancy/members';
import { createRole } from '@/lib/domain/tenancy/roles';
import { foundBusiness } from '@/tests/support/founding';

/** Websites a business builds for its customers, and private links to a version (20261226220000). */
const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

type Tenant = { db: SupabaseClient; organizationId: string; email: string };
const anon = () => createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

async function signUp(label: string) {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const db = anon();
  const { error: signInError } = await db.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;
  return { db, email };
}

async function newTenant(label: string): Promise<Tenant> {
  const account = await signUp(label);
  return { ...account, organizationId: await foundBusiness({ ownerEmail: account.email, name: `${label} Ltd`, displayName: 'Owner', timezone: 'America/Toronto', currency: 'CAD' }) };
}

async function pgQuery(text: string, values: unknown[] = []) {
  const pg = new Client(CONNECTION); await pg.connect();
  try { return await pg.query(text, values); } finally { await pg.end(); }
}

/** A client website with one saved version beyond the one it starts with. */
async function clientSite(t: Tenant, name = 'Harbour Bakery') {
  const customerId = await createContact(t.db, { organizationId: t.organizationId, name, email: `${randomUUID().slice(0, 8)}@bakery.test`, phone: '+14165550100' });
  await createWebsite(t.db, { organizationId: t.organizationId, templateKey: 'simple_brochure', customerId });
  const { siteId } = (await listClientWebsites(t.db, t.organizationId)).find((site) => site.customerId === customerId)!;
  const state = async () => (await siteEditorState(t.db, t.organizationId, siteId))!;
  const save = async (seoTitle: string) => {
    const from = (await state()).working!;
    return updateSiteDraft(t.db, { organizationId: t.organizationId, revisionId: from.id, content: { navigation: from.navigation, pages: from.pages.map((page) => (page.isHome ? { ...page, seoTitle } : page)) } });
  };
  return { customerId, siteId, state, save };
}

describe('websites for clients', () => {
  let agency: Tenant;
  beforeAll(async () => {
    if (!ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('Supabase test keys must be set.');
    agency = await newTenant('agency');
  }, 60_000);

  it('sits beside the business\'s own website, speaks for the client, and is never public from here', async () => {
    await createWebsite(agency.db, { organizationId: agency.organizationId, templateKey: 'simple_brochure' });
    const own = (await siteEditorState(agency.db, agency.organizationId))!;
    const site = await clientSite(agency);
    const first = await site.save('One');
    const second = await site.save('Two');
    const state = await site.state();
    expect(state.client).toMatchObject({ customerId: site.customerId, displayName: 'Harbour Bakery', contactPhone: '+14165550100' });
    expect(state.history.map((entry) => entry.status)).toEqual(['draft', 'saved']);
    expect(first).not.toBe(second);
    const shown = await sitePreview(agency.db, { organizationId: agency.organizationId, revisionId: second });
    expect(shown.profile.displayName).toBe('Harbour Bakery');
    expect(shown.brand.logoPath).toBeNull();

    await saveClientDetails(agency.db, { organizationId: agency.organizationId, siteId: site.siteId, details: { displayName: 'Harbour', tagline: 'Bread', intro: '', contactEmail: '', contactPhone: '', address: '', accent: '#AA3300' } });
    const after = await sitePreview(agency.db, { organizationId: agency.organizationId, revisionId: second });
    expect([after.profile, after.brand.accent]).toEqual([{ displayName: 'Harbour', tagline: 'Bread', intro: null, contactEmail: null, contactPhone: null, address: null }, '#aa3300']);
    await expect(saveClientDetails(agency.db, { organizationId: agency.organizationId, siteId: own.siteId, details: { displayName: 'x', tagline: '', intro: '', contactEmail: '', contactPhone: '', address: '', accent: '' } })).rejects.toThrow(/not in this organization/);

    // The business's own website is untouched, still the one with no customer, and still the one published.
    expect((await siteEditorState(agency.db, agency.organizationId))!.working!.id).toBe(own.working!.id);
    await expect(publishSiteRevision(agency.db, agency.organizationId, second)).rejects.toThrow(/client's own account/);
    await expect(pgQuery('update public.public_sites set current_published_revision_id = $1 where id = $2', [second, site.siteId])).rejects.toThrow(/client_is_not_public/);
    await publishSiteRevision(agency.db, agency.organizationId, own.working!.id);
    // A copy of an earlier version stays on its own website.
    await createSiteDraft(agency.db, { organizationId: agency.organizationId, fromRevisionId: first });
    expect((await site.state()).working!.copiedFromRevisionId).toBe(first);
    expect((await siteEditorState(agency.db, agency.organizationId))!.working).toBeNull();

    await expect(createWebsite(agency.db, { organizationId: agency.organizationId, customerId: site.customerId })).rejects.toThrow(/already has a website/);
    await expect(createWebsite(agency.db, { organizationId: agency.organizationId })).rejects.toThrow(/already has a website/);
  });

  it('keeps client websites to the business, and starting one to who may edit websites and read contacts', async () => {
    const site = await clientSite(agency, 'Private Client');
    const other = await newTenant('elsewhere');
    await expect(siteEditorState(other.db, agency.organizationId, site.siteId)).rejects.toThrow(/insufficient privilege/i);
    expect(await siteEditorState(other.db, other.organizationId, site.siteId)).toBeNull();
    await expect(listClientWebsites(other.db, agency.organizationId)).rejects.toThrow(/insufficient privilege/i);
    await expect(createWebsite(other.db, { organizationId: other.organizationId, customerId: site.customerId })).rejects.toThrow(/not in this organization/);

    const member = await signUp('site-editor');
    const roleId = await createRole(agency.db, { organizationId: agency.organizationId, name: 'Site editor', capabilities: ['website.edit'] });
    await addMember(agency.db, { organizationId: agency.organizationId, email: member.email, displayName: 'Ed', roleId });
    const customerId = await createContact(agency.db, { organizationId: agency.organizationId, name: 'Unread' });
    await expect(createWebsite(member.db, { organizationId: agency.organizationId, customerId })).rejects.toThrow(/insufficient privilege/i);
    expect((await siteEditorState(member.db, agency.organizationId, site.siteId))!.client!.displayName).toBe('Private Client');
    expect((await member.db.from('public_site_shares').select('*')).error?.code).toBe('42501');
  });

  it('shows one version to whoever holds a link, and takes their answer until it ends', async () => {
    const site = await clientSite(agency, 'Linked Client');
    const versionId = await site.save('Shown');
    const shareId = await createShare(agency.db, { organizationId: agency.organizationId, revisionId: versionId, recipient: 'Mara' });
    const { token } = (await site.state()).shares[0]!;
    const visitor = anon();

    // Somebody in the business looking at it does not count as the client having opened it.
    expect((await sharedSite(agency.db, token))!.site.revisionId).toBe(versionId);
    expect((await site.state()).shares[0]!.viewedAt).toBeNull();
    const seen = (await sharedSite(visitor, token))!;
    expect(seen).toMatchObject({ from: 'agency Ltd', recipient: 'Mara', response: null, site: { revisionId: versionId, profile: { displayName: 'Linked Client' } } });
    expect((await site.state()).shares[0]!.viewedAt).toBeTruthy();
    expect(await sharedSite(visitor, 'x'.repeat(64))).toBeNull();

    // A newer version is not what they were sent, until the link is moved to it.
    const newer = await site.save('Newer');
    expect((await sharedSite(visitor, token))!.site.revisionId).toBe(versionId);
    await expect(answerShare(visitor, { token, revisionId: newer, response: 'approved', name: 'Mara' })).rejects.toThrow(/newer version/);
    await expect(answerShare(visitor, { token, revisionId: versionId, response: 'approved', name: ' ' })).rejects.toThrow(/name/);
    await expect(answerShare(visitor, { token, revisionId: versionId, response: 'changes_requested', name: 'Mara' })).rejects.toThrow(/what should change/);
    await answerShare(visitor, { token, revisionId: versionId, response: 'changes_requested', name: 'Mara', note: 'Bigger photos' });
    const summary = async () => (await agency.db.rpc('home_studio_summary', { p_organization_id: agency.organizationId })).data as { changes: { site_id: string; client: string }[] };
    expect((await summary()).changes).toEqual([expect.objectContaining({ site_id: site.siteId, client: 'Linked Client' })]);

    // The next version answers it, and the same link shows it with the question asked again.
    const answered = await site.save('With bigger photos');
    expect((await summary()).changes).toEqual([]);
    await pointShare(agency.db, { organizationId: agency.organizationId, shareId, revisionId: answered });
    expect(await sharedSite(visitor, token)).toMatchObject({ response: null, site: { revisionId: answered } });
    await answerShare(visitor, { token, revisionId: answered, response: 'approved', name: 'Mara' });
    expect((await site.state()).shares[0]).toMatchObject({ response: 'approved', respondedName: 'Mara', answers: [{ response: 'changes_requested', note: 'Bigger photos' }, { response: 'approved', note: null }] });
    expect((await listClientWebsites(agency.db, agency.organizationId)).find((entry) => entry.siteId === site.siteId)).toMatchObject({ response: 'approved' });

    // Another website's version cannot be put behind this link, nor the link touched from another business.
    const elsewhere = await clientSite(agency, 'Another Client');
    await expect(pointShare(agency.db, { organizationId: agency.organizationId, shareId, revisionId: (await elsewhere.state()).working!.id })).rejects.toThrow(/link has ended/);
    const other = await newTenant('snoop');
    await expect(revokeShare(other.db, { organizationId: other.organizationId, shareId })).rejects.toThrow(/link has ended/);

    await pgQuery(`update public.public_site_shares set expires_at = now() - interval '1 minute' where id = $1`, [shareId]);
    expect(await sharedSite(visitor, token)).toBeNull();
    await pointShare(agency.db, { organizationId: agency.organizationId, shareId, revisionId: answered });
    await pgQuery(`update public.public_site_shares set expires_at = now() + interval '1 day' where id = $1`, [shareId]);
    await revokeShare(agency.db, { organizationId: agency.organizationId, shareId });
    expect(await sharedSite(visitor, token)).toBeNull();
    await expect(answerShare(visitor, { token, revisionId: answered, response: 'approved', name: 'Mara' })).rejects.toThrow(/ended/);
    expect((await site.state()).shares).toEqual([]);
    for (const name of ['create_public_site_share', 'client_websites', 'hand_over_client_website']) {
      expect((await visitor.rpc(name, { p_organization_id: agency.organizationId })).error, name).toBeTruthy();
    }
  });

  it('hands a version over to an account its author may edit, once the client approved it or the person goes ahead without', async () => {
    const site = await clientSite(agency, 'Moving Client');
    const versionId = await site.save('Ready');
    const client = await newTenant('moving');
    const target = { organizationId: agency.organizationId, revisionId: versionId, toOrganizationId: client.organizationId };
    await expect(handOverWebsite(agency.db, target)).rejects.toThrow(/insufficient privilege/i);
    const roleId = await createRole(client.db, { organizationId: client.organizationId, name: 'Agency', capabilities: ['organization.manage'] });
    await addMember(client.db, { organizationId: client.organizationId, email: agency.email, displayName: 'Agency', roleId });

    const refusal = await handOverWebsite(agency.db, target).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(DomainError);
    expect((refusal as DomainError).message).toMatch(/has not approved version/);
    await createShare(agency.db, { organizationId: agency.organizationId, revisionId: versionId });
    await answerShare(anon(), { token: (await site.state()).shares[0]!.token, revisionId: versionId, response: 'approved', name: 'Mo' });
    const received = await handOverWebsite(agency.db, target);

    let theirs = (await siteEditorState(client.db, client.organizationId))!;
    expect(theirs).toMatchObject({ client: null, published: null, working: { id: received, status: 'draft' } });
    expect(theirs.history[0]).toMatchObject({ name: 'From agency Ltd' });
    expect((await sitePreview(client.db, { organizationId: client.organizationId, revisionId: received })).profile.displayName).toBe('moving Ltd');
    await publishSiteRevision(client.db, client.organizationId, received);

    // A second one becomes their newest version; what they were working on is kept.
    const working = await createSiteDraft(client.db, { organizationId: client.organizationId });
    await submitSiteRevision(client.db, client.organizationId, working);
    const again = await handOverWebsite(agency.db, { ...target, revisionId: await site.save('Ready again'), withoutApproval: true });
    theirs = (await siteEditorState(client.db, client.organizationId))!;
    expect(theirs.working).toMatchObject({ id: again, stale: false, baseRevisionId: received });
    expect(theirs.history.find((entry) => entry.id === working)!.status).toBe('saved');
  });
});
