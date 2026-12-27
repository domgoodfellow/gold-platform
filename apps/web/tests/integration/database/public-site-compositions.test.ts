import { randomUUID } from 'node:crypto';
import { homeStarter, HOME_STARTER_OVERVIEW } from '@/features/marketing-site/home-starter';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  compositionTemplateDocument, createSiteDraft, createWebsite, listCompositionTemplates, publishedGoldHomepage, publishedGoldPage, publishSiteRevision,
  saveCompositionTemplate, siteEditorState, submitSiteRevision, updateSiteDraft,
} from '@/lib/domain/public-site/public-site';
import { removePage } from '@/lib/domain/public-site/composition';
import { builtInPage, isServedPath, SERVED_PATHS } from '@/lib/marketing/pages';
import { SiteFrameSchema, WebsiteContentSchema, type SiteFrame, type WebsiteContent, type WebsitePage, type WebsiteSection } from '@/lib/domain/public-site/schema';
import { exportVisualDocument, importVisualDocument, VisualDocumentSchema, type VisualDocument } from '@/lib/domain/public-site/visual-document';
import { startingDocument } from '@/lib/domain/public-site/visual-documents';
import continuity from '@/features/dev/composition-continuity.json';
import { ConnectedDocumentSchema } from '@/lib/domain/public-site/connected-sections';
import { startingConnectedDocument } from '@/lib/domain/public-site/visual-documents';
import { foundBusiness } from '@/tests/support/founding';
import { withJson, type JsonPath } from '@/tests/support/json-edit';

/**
 * Compositions are authored data (20261224100000): a website draft holds a composition section the
 * database checks with the same rules as the editor; it reaches the public site only by publishing,
 * survives restore, and is GildOps' own site's alone for now. Templates are the business's own, with
 * immutable versions, and an instance made from one never changes when the template does.
 */
const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

type Tenant = { db: SupabaseClient; organizationId: string };
let previousSettings: { gold_public_organization_id: string | null; gold_public_site_id: string | null };

async function pgQuery(text: string, values: unknown[] = []) {
  const pg = new Client(CONNECTION); await pg.connect();
  try { return await pg.query(text, values); } finally { await pg.end(); }
}

async function newTenant(label: string): Promise<Tenant> {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const db = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const { error: signInError } = await db.auth.signInWithPassword({ email, password });
  if (signInError) throw signInError;
  const organizationId = await foundBusiness({ ownerEmail: email, name: `${label} Ltd`, displayName: 'Owner', timezone: 'America/Toronto', currency: 'CAD' });
  await createWebsite(db, { organizationId, templateKey: 'simple_brochure' });
  return { db, organizationId };
}

/** Makes this business's website GildOps' own site, as the platform settings name it. */
async function makeGildOps(t: Tenant) {
  await pgQuery('update public.platform_settings set gold_public_organization_id = $1, gold_public_site_id = (select id from public.public_sites where organization_id = $1) where singleton', [t.organizationId]);
}

const section = (document: VisualDocument, source: { templateId: string; version: number } | null = null, overrides: string[] = []) =>
  ({ id: randomUUID(), kind: 'composition', document, source, overrides }) as WebsiteSection;

async function working(t: Tenant) {
  const state = (await siteEditorState(t.db, t.organizationId))!;
  if (state.working) return state.working;
  await createSiteDraft(t.db, { organizationId: t.organizationId });
  return (await siteEditorState(t.db, t.organizationId))!.working!;
}

/**
 * Puts `sections` at the top of the homepage of the working draft, through the editor's own RPC.
 * A composition that opens the page takes the place of the starter site's hero (one main heading).
 */
async function saveHome(t: Tenant, sections: WebsiteSection[]) {
  const draft = await working(t);
  const pages: WebsitePage[] = draft.pages.map((page) => (page.isHome ? { ...page, sections: [...sections, ...page.sections.filter((entry) => entry.kind !== 'hero')] } : page));
  return updateSiteDraft(t.db, { organizationId: t.organizationId, revisionId: draft.id, content: { pages, navigation: draft.navigation } });
}

/** Makes (or replaces) the working draft's page at `slug` with exactly `sections`. */
async function savePage(t: Tenant, slug: string, sections: WebsiteSection[]) {
  const draft = await working(t);
  const existing = draft.pages.find((page) => page.slug === slug);
  const page: WebsitePage = { id: existing?.id ?? randomUUID(), name: slug, slug, isHome: false, seoTitle: `${slug} · GildOps`, seoDescription: `The ${slug} page.`, sections };
  const pages = existing ? draft.pages.map((entry) => (entry.id === page.id ? page : entry)) : [...draft.pages, page];
  return updateSiteDraft(t.db, { organizationId: t.organizationId, revisionId: draft.id, content: { pages, navigation: draft.navigation } });
}

async function publish(t: Tenant, revisionId: string) {
  await submitSiteRevision(t.db, t.organizationId, revisionId);
  await publishSiteRevision(t.db, t.organizationId, revisionId);
}

/** The update RPC called directly, so a document the TypeScript schema would refuse reaches the database. */
async function rawSave(t: Tenant, pages: unknown) {
  const draft = await working(t);
  return t.db.rpc('update_public_site_draft', { p_organization_id: t.organizationId, p_revision_id: draft.id, p_pages: pages as never, p_navigation: draft.navigation as never });
}

const homeOf = (content: Pick<WebsiteContent, 'pages'>) => content.pages.find((page) => page.isHome)!;

/** How a page's stone may be broken, and how not. */
const crack = { id: 'crack-1', from: { piece: 'home-opening/call', at: 0.25 }, to: { away: [-12.5, 40] }, weight: 'fine' };
const STONES: unknown[] = [
  { cut: 'a1b2' }, { fractures: 'many' }, { cracks: [] }, { fractures: 'none', cracks: [crack, { ...crack, id: 'b', to: { piece: 'home-opening/day', at: 1 } }, { ...crack, id: 'b-1', from: { crack: 'crack-1', at: 0.5 }, weight: 'hairline' }] },
  { cracks: Array.from({ length: 400 }, (_, index) => ({ ...crack, id: `c-${index}` })) }, { cracks: Array.from({ length: 401 }, (_, index) => ({ ...crack, id: `c-${index}` })) },
  {}, null, { cut: 'A!' }, { fractures: 'lots' }, { cracks: null }, { cracks: [{ ...crack, weight: 'thick' }] }, { cracks: [{ ...crack, id: 'No' }] }, { cracks: [{ ...crack, z: 1 }] },
  { cracks: [{ ...crack, from: { piece: '', at: 0 } }] }, { cracks: [{ ...crack, from: { piece: 'x', at: 1.5 } }] }, { cracks: [{ ...crack, from: { away: [0, 0] } }] }, { cracks: [{ ...crack, to: { away: [0, 121] } }] }, { cracks: [{ ...crack, to: { away: [0] } }] },
  { cracks: [{ ...crack, from: { crack: 'crack-1', at: 0.5 }, to: { piece: 'x', at: 0 } }] },
];

describe('compositions are authored data in website revisions', () => {
  beforeAll(async () => {
    if (!ANON_KEY || !SERVICE_ROLE_KEY) throw new Error('Supabase test keys must be set.');
    previousSettings = (await pgQuery('select gold_public_organization_id, gold_public_site_id from public.platform_settings where singleton')).rows[0];
  }, 60_000);

  afterAll(async () => {
    await pgQuery('update public.platform_settings set gold_public_organization_id = $1, gold_public_site_id = $2 where singleton', [previousSettings.gold_public_organization_id, previousSettings.gold_public_site_id]);
  });

  it('agrees with the editor that both starting documents are valid, and refuses what it refuses', async () => {
    for (const mode of ['assembly', 'repair'] as const) {
      expect((await pgQuery('select app.visual_document_problem($1::jsonb) as problem', [JSON.stringify(startingDocument(mode))])).rows[0].problem).toBeNull();
    }
    const cases: [string, readonly (readonly [JsonPath, unknown])[], RegExp][] = [
      ['an unknown field', [[['fragments', 1, 'style'], 'color:red']], /piece does not match/],
      ['a link to another site', [[['fragments', 0, 'content', 'actions', 0, 'href'], 'https://example.com']], /piece does not match/],
      ['CSS in a colour', [[['materials', 1, 'light', 'top'], 'red;background:url(x)']], /material does not match/],
      ['overlapping areas', [[['layouts', 'wide', 'areas', 'first'], [0, 0, 2, 2]]], /overlap|outside/],
      ['a point outside the grid', [[['layouts', 'medium', 'seams', 0, 'points', 0], [999, 0]]], /outside the medium grid/],
      ['an offset beyond its limit', [[['motion', 'tracks', 0, 'from', 'wide', 'dx'], 61]], /animation does not match/],
      ['a repair with no missing piece', [[['motion', 'behavior', 'mode'], 'repair'], [['motion', 'behavior', 'missing'], null]], /missing piece/],
      ['another version', [[['version'], 2]], /not a supported composition format/],
    ];
    for (const [name, edits, message] of cases) {
      const document = withJson(startingDocument('assembly'), ...edits);
      const { problem } = (await pgQuery('select app.visual_document_problem($1::jsonb) as problem', [JSON.stringify(document)])).rows[0];
      expect(problem, name).toMatch(message);
    }
  });

  it('agrees with the editor on demonstrations and cracks (20261224120000)', async () => {
    const problem = async (document: unknown) => (await pgQuery('select app.visual_document_problem($1::jsonb) as problem', [JSON.stringify(document)])).rows[0].problem as string | null;
    const demo = { component: 'demo', view: 'agenda', title: 'Tuesday', items: [{ text: 'Boiler service', meta: '08:30' }, { text: 'Kitchen refit', meta: '11:00', icon: 'job', marked: true }] };
    const glint = startingDocument('assembly').layouts.wide.shimmer[0]!;
    const plain = startingDocument('assembly').layouts.wide.seams.findIndex((_, index) => !startingDocument('assembly').layouts.wide.shimmer.includes(index));
    const accepted = withJson(startingDocument('assembly'), [['fragments', 1, 'content'], demo], [['layouts', 'wide', 'seams', plain, 'style'], 'crack']);
    expect(VisualDocumentSchema.safeParse(accepted).success).toBe(true);
    expect(await problem(accepted)).toBeNull();
    const cases: [string, readonly (readonly [JsonPath, unknown])[]][] = [
      ['an unknown view', [[['fragments', 1, 'content'], { ...demo, view: 'screenshot' }]]],
      ['no items', [[['fragments', 1, 'content'], { ...demo, items: [] }]]],
      ['seven items', [[['fragments', 1, 'content'], { ...demo, items: Array.from({ length: 7 }, () => ({ text: 'An item', meta: '' })) }]]],
      ['a symbol outside the set', [[['fragments', 1, 'content'], { ...demo, items: [{ text: 'An item', meta: '', icon: 'https://example.com/x.svg' }] }]]],
      ['an unknown item field', [[['fragments', 1, 'content'], { ...demo, items: [{ text: 'An item', meta: '', html: '<b>x</b>' }] }]]],
      ['a mark that is not yes or no', [[['fragments', 1, 'content'], { ...demo, items: [{ text: 'An item', meta: '', marked: 'yes' }] }]]],
      ['an unknown seam style', [[['layouts', 'wide', 'seams', plain, 'style'], 'dashed']]],
      ['a glint along a crack', [[['layouts', 'wide', 'seams', glint, 'style'], 'crack']]],
    ];
    for (const [name, edits] of cases) {
      const document = withJson(startingDocument('assembly'), ...edits);
      expect(VisualDocumentSchema.safeParse(document).success, name).toBe(false);
      expect(await problem(document), name).not.toBeNull();
    }
  });

  it('agrees with the editor on connections (20261225100000)', async () => {
    const problem = async (document: unknown) => (await pgQuery('select app.visual_document_problem($1::jsonb) as problem', [JSON.stringify(document)])).rows[0].problem as string | null;
    const accepted = structuredClone(continuity);
    expect(VisualDocumentSchema.safeParse(accepted).success).toBe(true);
    expect(await problem(accepted)).toBeNull();
    // The other behaviours keep their meaning without an origin, and accept a null one.
    expect(await problem(startingDocument('assembly'))).toBeNull();
    expect(await problem(withJson(startingDocument('repair'), [['motion', 'behavior', 'origin'], null]))).toBeNull();
    const track = startingDocument('assembly').motion.tracks[0]!;
    const cases: [string, readonly (readonly [JsonPath, unknown])[]][] = [
      ['no origin', [[['motion', 'behavior', 'origin'], null]]],
      ['an origin that is not a piece', [[['motion', 'behavior', 'origin'], 'nowhere']]],
      ['an origin that is not an id', [[['motion', 'behavior', 'origin'], 7]]],
      ['a moving piece', [[['motion', 'tracks'], [{ ...track, fragment: 'customer' }]]]],
      ['an unknown behaviour', [[['motion', 'behavior', 'mode'], 'scatter']]],
    ];
    for (const [name, edits] of cases) {
      const document = withJson(structuredClone(continuity), ...edits);
      expect(VisualDocumentSchema.safeParse(document).success, name).toBe(false);
      expect(await problem(document), name).not.toBeNull();
    }
  });

  it('agrees with the editor on connected sections, and keeps them to GildOps\' site (20261225110000)', async () => {
    const problem = async (document: unknown) => (await pgQuery('select app.connected_document_problem($1::jsonb) as problem', [JSON.stringify(document)])).rows[0].problem as string | null;
    expect(await problem(startingConnectedDocument())).toBeNull();
    const branch = startingConnectedDocument().network.paths.findIndex((path) => path.id === 'branch');
    const down = startingConnectedDocument().network.paths.findIndex((path) => path.id === 'down');
    const cases: [string, readonly (readonly [JsonPath, unknown])[]][] = [
      ['a selector', [[['network', 'paths', 0, 'points', 1], { selector: '.vd-demo-title' }]]],
      ['a style', [[['bands', 0, 'components', 0, 'style'], 'position:fixed']]],
      ['a script link', [[['bands', 0, 'components', 0, 'content'], { component: 'link', title: 'A link', body: '', href: 'javascript:alert(1)' }]]],
      ['CSS in a colour', [[['gold', 'light', 'metal'], 'red;background:url(x)']]],
      ['an unknown tone', [[['bands', 1, 'tone'], 'photo']]],
      ['a point the component does not have', [[['network', 'paths', 0, 'points', 1, 'at', 'point'], 'item-5']]],
      ['a divider on a plain component', [[['bands', 0, 'components', 0, 'surface'], 'plain']]],
      ['a component that does not exist', [[['network', 'paths', 0, 'points', 1, 'at', 'component'], 'nobody']]],
      ['a section that does not exist', [[['network', 'paths', 0, 'points', 0], { band: 'nowhere', side: 'top' }]]],
      ['a branch from no line', [[['network', 'paths', branch, 'points', 0, 'join', 'path'], 'nothing']]],
      ['a branch from a point the line lacks', [[['network', 'paths', branch, 'points', 0, 'join', 'point'], 9]]],
      ['a branch from a branch', [[['network', 'paths', branch, 'points', 0, 'join'], { path: 'down', point: 1 }]]],
      ['a branch at a width its line is not drawn', [[['network', 'paths', down, 'widths'], ['wide']]]],
      ['two free points side by side', [[['network', 'paths', 0, 'points', 1], { edge: 'right' }]]],
      ['a width twice', [[['network', 'paths', 0, 'widths'], ['wide', 'wide']]]],
      ['shared component ids', [[['bands', 1, 'components', 0, 'id'], 'customer']]],
      ['a component past the twelfth column', [[['bands', 0, 'components', 1, 'span', 'wide'], 7]]],
      ['the page\'s main heading', [[['bands', 0, 'components', 0, 'content'], { component: 'intro', label: '', heading: 'A heading', level: 1, body: '', actions: [] }]]],
      ['an origin no component has', [[['motion', 'origin', 'point'], 'item-6']]],
      ['a scroll window backwards', [[['motion', 'scroll', 'end'], 0.9]]],
      ['another version', [[['version'], 2]]],
    ];
    for (const [name, edits] of cases) {
      const document = withJson(startingConnectedDocument(), ...edits);
      expect(ConnectedDocumentSchema.safeParse(document).success, name).toBe(false);
      expect(await problem(document), name).not.toBeNull();
    }

    const connected = { id: randomUUID(), kind: 'connected', document: startingConnectedDocument() } as WebsiteSection;
    const tenant = await newTenant('connected-tenant');
    await expect(saveHome(tenant, [connected])).rejects.toThrow();
    const gold = await newTenant('connected-gold');
    await makeGildOps(gold);
    const revision = await saveHome(gold, [connected]);
    const stored = homeOf((await pgQuery('select pages from public.public_site_revisions where id = $1', [revision])).rows[0]).sections[0];
    expect(stored).toEqual(connected);
    const home = homeOf(await working(gold));
    const extra = { ...connected, script: 'alert(1)' };
    const { error } = await rawSave(gold, (await working(gold)).pages.map((page) => (page.id === home.id ? { ...page, sections: [extra] } : page)));
    expect(error?.message).toMatch(/connected sections do not match/);
    const broken = withJson(connected, [['document', 'network', 'paths', 0, 'points', 1, 'at', 'point'], 'item-5']);
    const refused = await rawSave(gold, (await working(gold)).pages.map((page) => (page.id === home.id ? { ...page, sections: [broken] } : page)));
    expect(refused.error?.message).toMatch(/connected sections: a line names a point that no component has/);
  });

  it('keeps a composition out of a business\'s own website, and refuses an invalid one on GildOps\' site', async () => {
    const tenant = await newTenant('composition-tenant');
    await expect(saveHome(tenant, [section(startingDocument('assembly'))])).rejects.toThrow();
    const gold = await newTenant('composition-gold');
    await makeGildOps(gold);
    const home = homeOf(await working(gold));
    const broken = { ...section(startingDocument('repair')), document: { ...startingDocument('repair'), motion: { ...startingDocument('repair').motion, socket: 'p1' } } };
    const { error } = await rawSave(gold, (await working(gold)).pages.map((page) => (page.id === home.id ? { ...page, sections: [broken] } : page)));
    expect(error?.message).toMatch(/only a moving piece can leave a socket/);
  });

  it('shows a draft only in preview, publishes exactly what was saved, and keeps it through restore', async () => {
    const gold = await newTenant('composition-publish');
    await makeGildOps(gold);
    // The first published revision, without a composition.
    const first = await working(gold);
    await submitSiteRevision(gold.db, gold.organizationId, first.id);
    await publishSiteRevision(gold.db, gold.organizationId, first.id);
    const firstRevisionId = first.id;

    const document = startingDocument('repair');
    document.name = 'Dialer opening, edited';
    document.canvas.maxWidth = 1280;
    const added = section(document);
    const draftId = await saveHome(gold, [added]);

    // Reloading the editor reads back the same document.
    const reloaded = homeOf((await siteEditorState(gold.db, gold.organizationId))!.working!).sections.find((entry) => entry.id === added.id);
    expect(reloaded).toEqual(added);
    // The public homepage does not have it yet.
    const before = await publishedGoldHomepage(gold.db);
    expect(before.sections.some((entry) => entry.kind === 'composition')).toBe(false);

    await submitSiteRevision(gold.db, gold.organizationId, draftId);
    await publishSiteRevision(gold.db, gold.organizationId, draftId);
    const after = await publishedGoldHomepage(createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } }));
    expect(after.sections.find((entry) => entry.id === added.id)).toEqual(added);
    // A published revision is a fixed record.
    await expect(pgQuery("update public.public_site_revisions set pages = jsonb_set(pages, '{0,name}', '\"Changed\"') where id = $1", [draftId])).rejects.toThrow(/immutable/);

    // Restoring the first revision drops it; restoring the composition's revision brings it back exactly.
    await createSiteDraft(gold.db, { organizationId: gold.organizationId, fromRevisionId: firstRevisionId });
    const restored = (await siteEditorState(gold.db, gold.organizationId))!.working!;
    expect(homeOf(restored).sections.some((entry) => entry.kind === 'composition')).toBe(false);
    await createSiteDraft(gold.db, { organizationId: gold.organizationId, fromRevisionId: draftId });
    const back = (await siteEditorState(gold.db, gold.organizationId))!;
    expect(back.working).toBeNull();
    expect(homeOf(back.published!).sections.find((entry) => entry.kind === 'composition')).toEqual(added);
  });

  it('keeps GildOps\' header, footer and colours with the revision, and to GildOps\' site (20261225130000)', async () => {
    const gold = await newTenant('frame-gold');
    const business = await newTenant('frame-business');
    await makeGildOps(gold);
    const save = async (t: Tenant, frame: SiteFrame | null | undefined) => {
      const draft = await working(t);
      return updateSiteDraft(t.db, { organizationId: t.organizationId, revisionId: draft.id, content: { pages: draft.pages, navigation: draft.navigation, frame } });
    };
    // An unchanged website says it has a frame to change, and the public projection does not mention one.
    const firstId = (await working(gold)).id;
    expect((await working(gold)).frame).toBeNull();
    await publish(gold, firstId);
    expect('frame' in await publishedGoldHomepage(gold.db)).toBe(false);

    const frame: SiteFrame = { header: { action: { label: 'Talk to us', href: '/demo' } }, theme: { gold: '#4477aa', dark: { page: '#000011' } } };
    const changedId = await save(gold, frame);
    expect('frame' in await publishedGoldHomepage(gold.db)).toBe(false);
    // A save that does not name the frame, as an older application's does not, leaves it as it is.
    await save(gold, undefined);
    expect((await working(gold)).frame).toEqual(frame);
    await publish(gold, changedId);
    expect((await publishedGoldHomepage(gold.db)).frame).toEqual(frame);
    await expect(pgQuery('update public.public_site_revisions set frame = null where id = $1', [changedId])).rejects.toThrow(/immutable/);

    // A new draft starts from it; saving the built-in frame clears it; restoring brings it back.
    expect((await working(gold)).frame).toEqual(frame);
    const clearedId = await save(gold, null);
    expect((await working(gold)).frame).toBeNull();
    expect(clearedId).not.toBe(changedId);
    await createSiteDraft(gold.db, { organizationId: gold.organizationId, fromRevisionId: changedId });
    expect((await working(gold)).frame).toEqual(frame);

    // A business's website has none, and cannot be given one.
    expect((await working(business)).frame).toBeUndefined();
    await expect(save(business, frame)).rejects.toThrow();

    const link = { label: 'Pricing', href: '/pricing' };
    for (const entry of [frame, { look: 'mended' }, { look: 'plain' }, { look: 'porcelain' }, { look: null }, { look: 'mended', theme: { closing: '#101010' } }, {}, { header: {} }, { header: { products: false } }, { header: { products: true } }, { header: { links: [] } }, { header: { links: [link] } }, { header: { links: [null] } }, { header: { links: Array.from({ length: 9 }, () => link) } }, { header: { action: { label: 'Out', href: 'https://example.test' } } }, { header: null }, { footer: { columns: [] } }, { footer: {} }, { footer: { columns: [{ heading: 'Empty', links: [] }] } }, { footer: { columns: [{ heading: 'Company', links: [link] }] } }, { footer: { columns: Array.from({ length: 5 }, () => ({ heading: 'Company', links: [link] })) } }, { theme: {} }, { theme: { light: {} } }, { theme: { gold: 'red' } }, { theme: { gold: '#D6AC43' } }, { theme: { gold: null } }, { theme: { light: { page: '#ffffff' }, footer: '#000000' } }, { theme: { light: { border: '#ffffff' } } }, { script: 'x' }, [], 'x']) {
      const { problem } = (await pgQuery('select app.public_site_frame_problem($1::jsonb) as problem', [JSON.stringify(entry)])).rows[0];
      expect(problem === null, `${JSON.stringify(entry)} -> ${problem}`).toBe(SiteFrameSchema.safeParse(entry).success);
    }
  });

  it('checks where a piece\'s content stands as Studio does (20261225150000)', async () => {
    for (const place of [undefined, { x: 'fill', y: 'start' }, { x: 'start', y: 'end' }, { x: 'start' }, { x: 'left', y: 'start' }, { x: 'start', y: 'fill' }, {}, null, 'start', { x: 'end', y: 'end', z: 1 }]) {
      const document = structuredClone(startingDocument('assembly')) as unknown as { fragments: Record<string, unknown>[] };
      if (place !== undefined) document.fragments[1]!.place = place;
      const { problem } = (await pgQuery('select app.visual_document_problem($1::jsonb) as problem', [JSON.stringify(document)])).rows[0];
      expect(problem === null, `${JSON.stringify(place)} -> ${problem}`).toBe(VisualDocumentSchema.safeParse(document).success);
    }
  });

  it('checks what a hollow says, where pieces come from, how a demonstration is shown and the page seen whole as Studio does (20261225160000)', async () => {
    type Loose = { fragments: Record<string, unknown>[]; motion: { behavior: Record<string, unknown> } };
    const verdict = async (change: (document: Loose) => void, name: string) => {
      const document = structuredClone(startingDocument('assembly')) as unknown as Loose;
      change(document);
      const { problem } = (await pgQuery('select app.visual_document_problem($1::jsonb) as problem', [JSON.stringify(document)])).rows[0];
      expect(problem === null, `${name} -> ${problem}`).toBe(VisualDocumentSchema.safeParse(document).success);
    };
    for (const gap of [{ title: 'Nobody answers.', body: '' }, { title: 'A', body: 'b'.repeat(120) }, { title: '', body: '' }, { title: 'x'.repeat(61), body: '' }, { title: 'x', body: 'b'.repeat(121) }, { title: 'x' }, { title: 'x', body: '', z: 1 }, {}, null, 'x']) await verdict((document) => { document.fragments[1]!.gap = gap; }, JSON.stringify(gap));
    for (const from of ['side', 'below', 'around', null, 1]) await verdict((document) => { document.motion.behavior.from = from; }, String(from));
    for (const hold of [0, 1.05, 4, 4.1, -1, '1', null]) await verdict((document) => { (document.motion as unknown as { scroll: Record<string, unknown> }).scroll.hold = hold; }, `hold ${hold}`);
    for (const view of ['call', 'talk', 'facts', 'wave', 'chart', 'keypad', 'video', null]) await verdict((document) => { document.fragments[1]!.content = { component: 'demo', view, title: 'T', items: [{ text: 'A', meta: '1' }] }; }, String(view));

    const page = { id: '00000000-0000-4000-8000-000000000001', name: 'Home', slug: '', isHome: true, seoTitle: 'Home', seoDescription: 'Home', sections: [] };
    for (const presentation of [{ overview: { heading: 'All of it.', body: '' } }, { flow: 'stack', overview: { heading: 'All of it.', body: 'Here.' } }, { overview: { heading: '', body: '' } }, { overview: { heading: 'x'.repeat(121), body: '' } }, { overview: { heading: 'x' } }, { overview: { heading: 'x', body: '', z: 1 } }, { overview: null }, { overview: 'x' }, {},
      ...STONES.map((stone) => ({ stone }))]) {
      const pages = [{ ...page, presentation }];
      const { problem } = (await pgQuery('select app.public_site_content_problem($1::jsonb, $2::jsonb) as problem', [JSON.stringify(pages), '[]'])).rows[0];
      expect(problem === null, `${JSON.stringify(presentation)} -> ${problem}`).toBe(WebsiteContentSchema.safeParse({ pages, navigation: [] }).success);
    }
    // The starting homepage is one the database accepts, its form included.
    const starter = [{ ...page, sections: homeStarter(() => randomUUID()), presentation: { overview: HOME_STARTER_OVERVIEW } }];
    expect((await pgQuery('select app.public_site_content_problem($1::jsonb, $2::jsonb) as problem', [JSON.stringify(starter), '[]'])).rows[0].problem).toBeNull();
  });

  it('serves an edited page of GildOps\' website in place of the built-in one, and only there (20261225140000)', async () => {
    const gold = await newTenant('pages-gold');
    const business = await newTenant('pages-business');
    await makeGildOps(gold);
    const save = async (t: Tenant, change: (content: WebsiteContent) => WebsiteContent) => {
      const draft = await working(t);
      await updateSiteDraft(t.db, { organizationId: t.organizationId, revisionId: draft.id, content: change({ pages: draft.pages, navigation: draft.navigation }) });
      return draft.id;
    };
    const without = (content: WebsiteContent) => content.pages.filter((page) => isServedPath(page.slug)).reduce((next, page) => removePage(next, page.id).content, content);
    const pages = SERVED_PATHS.map((slug) => builtInPage(slug, () => randomUUID()));

    // Nothing at a path: the route draws the built-in page. A page kept there by hand changes nothing.
    await publish(gold, await save(gold, (content) => ({ ...without(content), pages: [...without(content).pages, { ...pages.find((page) => page.slug === 'sales')!, complete: undefined }] })));
    for (const slug of SERVED_PATHS) expect(await publishedGoldPage(gold.db, slug), slug).toBeNull();

    // Every built-in page is one the database accepts, and it is served exactly as it was saved.
    await publish(gold, await save(gold, (content) => ({ ...without(content), pages: [...without(content).pages, ...pages] })));
    for (const page of pages) expect(await publishedGoldPage(gold.db, page.slug), page.slug).toMatchObject({ sections: page.sections, seoTitle: page.seoTitle, complete: true });
    // Taking the page out returns to the built-in one.
    await publish(gold, await save(gold, without));
    expect(await publishedGoldPage(gold.db, 'sales')).toBeNull();

    // A business may use the new ordinary kinds, and none of what is GildOps' own.
    const demo = pages.find((page) => page.slug === 'demo')!;
    const dialer = pages.find((page) => page.slug === 'dialer')!;
    const about = (sections: WebsiteSection[], extra: Partial<WebsitePage> = {}) => (content: WebsiteContent): WebsiteContent => ({ ...content, pages: [...content.pages.filter((page) => page.slug !== 'about-us'), { ...demo, id: randomUUID(), slug: 'about-us', complete: undefined, ...extra, sections }] });
    await save(business, about(dialer.sections.filter((section) => section.kind === 'details' || section.kind === 'faq')));
    await expect(save(business, about(demo.sections))).rejects.toThrow();
    await expect(save(business, about(dialer.sections.slice(0, 1)))).rejects.toThrow();
    await expect(save(business, about([], { complete: true }))).rejects.toThrow();

    // Studio and the database agree on every new shape.
    const id = randomUUID();
    const item = { title: 'A', body: 'B' };
    const base = { id, kind: 'details', layout: 'columns', heading: 'H', body: '', items: [item], note: '' };
    const offered = { product: 'sales', summary: 'S', needs: '', worksWith: '' };
    const link = { label: 'Pricing', href: '/pricing' };
    const cases: unknown[] = [
      base, { ...base, layout: 'grid' }, { ...base, items: [] }, { ...base, items: [], heading: '' }, { ...base, items: {} }, { ...base, items: null }, { ...base, items: [{ title: '', body: '' }] }, { ...base, items: [null] },
      { ...base, items: [{ ...item, points: [{ title: '', body: 'x' }] }] }, { ...base, items: [{ ...item, points: [] }] }, { ...base, items: [{ ...item, points: [{ body: 'x' }] }] }, { ...base, items: [{ ...item, href: '/x' }] }, { ...base, items: Array.from({ length: 13 }, () => item) },
      { ...base, link }, { ...base, link: { label: 'Out', href: 'https://example.test' } }, { ...base, note: 'x'.repeat(601) },
      { ...base, anchor: 'compare' }, { ...base, anchor: '1st' }, { ...base, anchor: '' }, { ...base, anchor: null }, { ...base, anchor: 'a'.repeat(41) }, { ...base, anchor: 'contact' },
      { id, kind: 'faq', heading: 'H', items: [{ question: 'Q', answer: 'A' }] }, { id, kind: 'faq', heading: 'H', items: [] }, { id, kind: 'faq', heading: '', items: [{ question: 'Q', answer: 'A' }] }, { id, kind: 'faq', heading: 'H', items: [{ question: 'Q' }] },
      { id, kind: 'offerings', heading: 'H', body: '', items: [offered] }, { id, kind: 'offerings', heading: 'H', body: '', items: [offered, offered] }, { id, kind: 'offerings', heading: 'H', body: '', items: [{ ...offered, product: 'A B' }] }, { id, kind: 'offerings', heading: 'H', body: '', items: [{ ...offered, price: '1' }] },
      { id, kind: 'live', part: 'plans' }, { id, kind: 'live', part: 'script' }, { id, kind: 'live' }, { id, kind: 'live', part: 'plans', html: 'x' },
      { id, kind: 'hero', variant: 'panel', eyebrow: '', heading: 'H', body: 'B' }, { id, kind: 'hero', variant: 'left', eyebrow: '', heading: 'H', body: 'B', pageActions: true }, { id, kind: 'hero', variant: 'left', eyebrow: '', heading: 'H', body: 'B', pageActions: false }, { id, kind: 'hero', variant: 'left', eyebrow: '', heading: 'H', body: 'B', primaryCta: null },
      { id, kind: 'cta', heading: 'H', body: 'B' }, { id, kind: 'cta', heading: 'H', body: 'B', secondaryCta: link, pageActions: true }, { ...base, pageActions: true },
    ];
    for (const entry of cases) {
      const content = [{ ...demo, id: randomUUID(), slug: '', isHome: true, complete: undefined, sections: [entry] }];
      const { problem } = (await pgQuery('select app.public_site_content_problem($1::jsonb, $2::jsonb) as problem', [JSON.stringify(content), '[]'])).rows[0];
      expect(problem === null, `${JSON.stringify(entry)} -> ${problem}`).toBe(WebsiteContentSchema.safeParse({ pages: JSON.parse(JSON.stringify(content)), navigation: [] }).success);
    }
  });

  it('exports a document that imports as a separate composition drawn from identical data', async () => {
    const gold = await newTenant('composition-roundtrip');
    await makeGildOps(gold);
    const original = section(startingDocument('assembly'));
    await saveHome(gold, [original]);
    const stored = homeOf((await siteEditorState(gold.db, gold.organizationId))!.working!).sections[0] as Extract<WebsiteSection, { kind: 'composition' }>;
    const file = exportVisualDocument(stored.document);
    const imported = importVisualDocument(file);
    if ('error' in imported) throw new Error(imported.error);
    // A copy that opens its page goes on a page of its own: a page has one main heading.
    const copy = section(imported.document);
    await savePage(gold, 'copy', [copy]);
    const sections = (await siteEditorState(gold.db, gold.organizationId))!.working!.pages.flatMap((page) => page.sections);
    const [a, b] = [sections.find((entry) => entry.id === original.id), sections.find((entry) => entry.id === copy.id)] as Extract<WebsiteSection, { kind: 'composition' }>[];
    expect(a!.id).not.toBe(b!.id);
    expect(b!.document).toEqual(a!.document);
    expect(b!.source).toBeNull();
  });
  it('holds one main heading per page, and lets an opening ask for the page\'s own actions but never write them', async () => {
    const gold = await newTenant('composition-headings');
    await makeGildOps(gold);
    const draft = await working(gold);
    const hero = homeOf(draft).sections.find((entry) => entry.kind === 'hero');
    expect(hero).toBeDefined();
    const opening = section(startingDocument('repair'));
    const pagesWith = (sections: unknown[]) => draft.pages.map((page) => (page.isHome ? { ...page, sections } : page));
    expect((await rawSave(gold, pagesWith([hero, opening]))).error?.message).toMatch(/more than one main heading/);
    expect((await rawSave(gold, pagesWith([opening, section(startingDocument('assembly'))]))).error?.message).toMatch(/more than one main heading/);
    const lower = withJson(startingDocument('repair'), [['fragments', 0, 'content', 'level'], 2]) as VisualDocument;
    expect((await rawSave(gold, pagesWith([hero, section(lower)]))).error).toBeNull();

    const problem = async (value: unknown) => (await pgQuery('select app.visual_document_problem($1::jsonb) as problem', [JSON.stringify(value)])).rows[0].problem;
    expect(await problem(startingDocument('repair'))).toBeNull();
    expect(await problem(withJson(startingDocument('repair'), [['fragments', 0, 'content', 'pageActions'], 'Get started']))).toMatch(/piece does not match/);
  });

  it('serves the Dialer page from GildOps\' published website, on its own, and no other page', async () => {
    const gold = await newTenant('composition-dialer');
    await makeGildOps(gold);
    const anonymous = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    expect(await publishedGoldPage(anonymous, 'dialer')).toBeNull();

    const repair = startingDocument('repair');
    const opening = section(repair);
    await savePage(gold, 'dialer', [opening]);
    const draftId = await savePage(gold, 'about', [section(startingDocument('assembly'))]);
    // A draft is not served.
    expect(await publishedGoldPage(anonymous, 'dialer')).toBeNull();
    await publish(gold, draftId);
    const home = await publishedGoldHomepage(anonymous);
    const dialer = await publishedGoldPage(anonymous, 'dialer');
    expect(dialer).toMatchObject({ organizationId: gold.organizationId, revisionId: draftId, revisionNumber: home.revisionNumber, seoTitle: 'dialer · GildOps' });
    expect(dialer!.sections).toEqual([opening]);
    // Its own page: the homepage has no composition of its own.
    expect(home.sections.some((entry) => entry.kind === 'composition')).toBe(false);
    // Only the paths GildOps' routes serve: another published page stays off the root.
    expect(await publishedGoldPage(anonymous, 'about')).toBeNull();
    expect(await publishedGoldPage(anonymous, '')).toBeNull();

    // Editing the Dialer page alone, then publishing, changes only the Dialer page.
    const edited = { ...opening, document: { ...repair, canvas: { ...repair.canvas, maxWidth: 1280 } } } as WebsiteSection;
    const next = await savePage(gold, 'dialer', [edited]);
    await publish(gold, next);
    expect((await publishedGoldPage(anonymous, 'dialer'))!.sections).toEqual([edited]);
    expect((await publishedGoldHomepage(anonymous)).sections).toEqual(home.sections);

    // A business that is not GildOps' site is never read by it.
    const other = await newTenant('composition-dialer-other');
    const otherDraft = await working(other);
    await updateSiteDraft(other.db, { organizationId: other.organizationId, revisionId: otherDraft.id, content: { pages: [...otherDraft.pages, { id: randomUUID(), name: 'Dialer', slug: 'dialer', isHome: false, seoTitle: 'Theirs', seoDescription: 'Theirs', sections: [] }], navigation: otherDraft.navigation } });
    await publish(other, otherDraft.id);
    expect((await publishedGoldPage(anonymous, 'dialer'))!.organizationId).toBe(gold.organizationId);
  });
});

describe('composition templates', () => {
  beforeAll(async () => {
    previousSettings ??= (await pgQuery('select gold_public_organization_id, gold_public_site_id from public.platform_settings where singleton')).rows[0];
  });

  afterAll(async () => {
    await pgQuery('update public.platform_settings set gold_public_organization_id = $1, gold_public_site_id = $2 where singleton', [previousSettings.gold_public_organization_id, previousSettings.gold_public_site_id]);
  });

  it('keeps every version as saved, and an instance pinned to its version when the template changes', async () => {
    const gold = await newTenant('composition-templates');
    await makeGildOps(gold);
    const v1 = startingDocument('assembly');
    const first = await saveCompositionTemplate(gold.db, { organizationId: gold.organizationId, templateId: null, name: 'Opening', document: v1 });
    expect(first.version).toBe(1);

    const instance = section(await compositionTemplateDocument(gold.db, { organizationId: gold.organizationId, ...first }), first);
    await saveHome(gold, [instance]);

    const v2 = startingDocument('assembly');
    v2.gold.width = 4;
    const second = await saveCompositionTemplate(gold.db, { organizationId: gold.organizationId, templateId: first.templateId, name: 'Opening', document: v2 });
    expect(second).toEqual({ templateId: first.templateId, version: 2 });
    expect(await listCompositionTemplates(gold.db, gold.organizationId)).toEqual([expect.objectContaining({ id: first.templateId, name: 'Opening', version: 2 })]);

    // Version 1 is unchanged, and so is the composition made from it.
    expect(await compositionTemplateDocument(gold.db, { organizationId: gold.organizationId, ...first })).toEqual(v1);
    const kept = homeOf((await siteEditorState(gold.db, gold.organizationId))!.working!).sections.find((entry) => entry.id === instance.id);
    expect(kept).toEqual(instance);

    await expect(pgQuery('update public.public_composition_template_versions set document = document where template_id = $1', [first.templateId])).rejects.toThrow(/immutable/);
  });

  it('refuses an invalid template, a template of another business and a pin to a version that does not exist', async () => {
    const gold = await newTenant('composition-isolation');
    await makeGildOps(gold);
    const other = await newTenant('composition-other');
    const broken = withJson(startingDocument('repair'), [['fragments', 0, 'content', 'actions', 0, 'href'], 'javascript:alert(1)']);
    await expect(saveCompositionTemplate(other.db, { organizationId: other.organizationId, templateId: null, name: 'Bad', document: broken as VisualDocument })).rejects.toThrow();
    const { error: rawError } = await other.db.rpc('save_composition_template', { p_organization_id: other.organizationId, p_template_id: null as unknown as string, p_name: 'Bad', p_document: broken as never });
    expect(rawError?.message).toMatch(/supported vocabulary/);

    const theirs = await saveCompositionTemplate(other.db, { organizationId: other.organizationId, templateId: null, name: 'Theirs', document: startingDocument('assembly') });
    // Another business can neither read nor extend it, nor pin a page to it.
    await expect(compositionTemplateDocument(gold.db, { organizationId: other.organizationId, ...theirs })).rejects.toThrow();
    await expect(compositionTemplateDocument(gold.db, { organizationId: gold.organizationId, ...theirs })).rejects.toThrow();
    await expect(saveCompositionTemplate(gold.db, { organizationId: gold.organizationId, templateId: theirs.templateId, name: 'Mine', document: startingDocument('assembly') })).rejects.toThrow();
    await expect(saveHome(gold, [section(startingDocument('assembly'), theirs)])).rejects.toThrow();
    const mine = await saveCompositionTemplate(gold.db, { organizationId: gold.organizationId, templateId: null, name: 'Mine', document: startingDocument('assembly') });
    await expect(saveHome(gold, [section(startingDocument('assembly'), { ...mine, version: 9 })])).rejects.toThrow();

    // Nobody signed out reaches templates at all; the tables are not readable directly.
    const anonymous = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    expect((await anonymous.rpc('list_composition_templates', { p_organization_id: gold.organizationId })).error).not.toBeNull();
    const direct = await gold.db.from('public_composition_template_versions' as never).select('*');
    expect(direct.error).not.toBeNull();
  });
});
