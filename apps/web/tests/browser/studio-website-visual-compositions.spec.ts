import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { Client } from 'pg';
import { OWNER_STORAGE_STATE } from './helpers';
import { loadStudioFixture } from './studio-fixture';
import type { VisualDocument } from '../../lib/domain/public-site/visual-document';

/**
 * Visual compositions authored in Studio as data, on GildOps' website (the disposable business is
 * made GildOps' for the run), with no source change between steps:
 * - the homepage's assembly takes its hero's place, is published (A), revised and published (B),
 *   and A is restored, previewed and published again, reproducing A on `/`;
 * - the Dialer page is its own page at `/dialer`, with its own repair composition, edited and
 *   published without touching the homepage, and with the Dialer's own (catalogue) actions;
 * - a template's instances keep their version, override what they change, update keeping that
 *   override, and a detached instance never follows the template;
 * - an export imports as a separate composition drawn identically; invalid imports are refused;
 * - the editor fits desktop, tablet and phone widths.
 */
const SHOTS = path.join(__dirname, '..', '..', '..', '..', '.artifacts', 'studio-compositions');
const CONNECTION = () => process.env.SUPABASE_DB_URL!;

mkdirSync(SHOTS, { recursive: true });
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });

test.use({ storageState: OWNER_STORAGE_STATE });

type Composition = { id: string; kind: 'composition'; document: VisualDocument; source: { templateId: string; version: number } | null; overrides: string[] };
type StoredPage = { name: string; slug: string; isHome: boolean; sections: { id: string; kind: string }[] };

/** Sets a native range input the way a person dragging it would: React hears an input event. */
async function setRange(input: Locator, value: number) {
  await input.evaluate((element, next) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(element, String(next));
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }, value);
}

/**
 * The share of pixels of two screenshots that match no pixel of the other in the same column
 * within one row, by 8 of 255 in every channel: text rounded a pixel apart is the same text.
 */
async function pixelDifference(page: Page, a: Buffer, b: Buffer) {
  return page.evaluate(async ([first, second]) => {
    const load = (data: string) => new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = `data:image/png;base64,${data}`;
    });
    const [x, y] = await Promise.all([load(first), load(second)]);
    const width = Math.min(x.width, y.width);
    const height = Math.min(x.height, y.height);
    const pixels = (image: HTMLImageElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, width, height).data;
    };
    const [p, q] = [pixels(x), pixels(y)];
    const near = (i: number, j: number) => Math.abs(p[i]! - q[j]!) <= 8 && Math.abs(p[i + 1]! - q[j + 1]!) <= 8 && Math.abs(p[i + 2]! - q[j + 2]!) <= 8;
    let different = 0;
    let counted = 0;
    for (let row = 1; row < height - 1; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const i = (row * width + column) * 4;
        counted += 1;
        if (!near(i, i) && !near(i, i - width * 4) && !near(i, i + width * 4)) different += 1;
      }
    }
    return { widths: [x.width, y.width], heights: [x.height, y.height], share: different / counted };
  }, [a.toString('base64'), b.toString('base64')] as const);
}

/**
 * A stage's markup with what the controllers write as the reader scrolls (progress, light,
 * glints, whether it is driven yet) taken out, and its own id named `ID`: what was authored.
 */
async function stageMarkup(stage: Locator, id?: string) {
  const html = await stage.evaluate((element) => element.outerHTML);
  return (id ? html.replaceAll(id, 'ID') : html)
    .replace(/--kg-progress:\s*[^;"]*;?\s*/g, '')
    .replace(/--light(-[a-z]+)?:\s*[^;"]*;?\s*/g, '')
    .replace(/ data-shimmer="[^"]*"/g, '')
    .replace(/ data-motion-live=""/g, '')
    // A style the browser has rewritten after a script wrote to it is spaced differently.
    .replace(/style="([^"]*)"/g, (_, style: string) => `style="${style.replace(/\s*([:;])\s*/g, '$1').replace(/;$/, '')}"`);
}

// --- The database, read as the test's witness ------------------------------------------------

async function query<T>(text: string, values: unknown[]): Promise<T[]> {
  const pg = new Client(CONNECTION());
  await pg.connect();
  try { return (await pg.query(text, values)).rows as T[]; } finally { await pg.end(); }
}

async function pagesOf(revisionId: string): Promise<StoredPage[]> {
  return (await query<{ pages: StoredPage[] }>('select pages from public.public_site_revisions where id = $1', [revisionId]))[0]!.pages;
}

async function compositionsOn(revisionId: string, slug: string): Promise<Composition[]> {
  const page = (await pagesOf(revisionId)).find((entry) => entry.slug === slug);
  return (page?.sections ?? []).filter((section): section is Composition => section.kind === 'composition');
}

async function workingRevision(organizationId: string): Promise<string> {
  return (await query<{ id: string }>("select id from public.public_site_revisions where organization_id = $1 and status = 'draft' order by created_at desc limit 1", [organizationId]))[0]!.id;
}

async function publishedRevision(organizationId: string): Promise<{ id: string; number: number }> {
  return (await query<{ id: string; number: number }>('select r.id, r.revision_number as number from public.public_sites s join public.public_site_revisions r on r.id = s.current_published_revision_id where s.organization_id = $1', [organizationId]))[0]!;
}

// --- Studio, driven as the owner drives it ---------------------------------------------------

const structure = (page: Page) => page.getByRole('navigation', { name: 'Website structure' });
const inspector = (page: Page) => page.locator('[data-part="composition"]');
const canvas = (page: Page) => page.locator('iframe[title^="Canvas"]').first().contentFrame();

/** A current draft to work in: a stale one is discarded first, and one is created if none is open. */
async function freshDraft(page: Page, studio: string) {
  await page.goto(studio);
  const stale = page.getByText('Draft is based on an older revision.');
  const create = page.getByRole('button', { name: /^Create draft/ });
  await expect(stale.or(create).or(structure(page).getByRole('button', { name: 'Add section' })).first()).toBeVisible();
  if (await stale.isVisible()) {
    await discard(page);
    await expect(create).toBeVisible();
  }
  if (await create.isVisible()) await create.click();
  await expect(structure(page).getByRole('button', { name: 'Add section' })).toBeVisible();
}

async function discard(page: Page) {
  await page.getByRole('button', { name: 'Discard draft' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /^Discard revision/ }).click();
  await expect(page.getByRole('button', { name: /^Create draft/ })).toBeVisible();
}

async function openPage(page: Page, name: string) {
  await structure(page).getByRole('button', { name: new RegExp(`^${name}\\s*/`) }).click();
  await expect(structure(page).getByRole('list', { name: `Sections of ${name}` })).toBeVisible();
}

async function addPage(page: Page, name: string) {
  await structure(page).getByRole('button', { name: 'Add page' }).click();
  await structure(page).getByLabel('Page name').fill(name);
  await structure(page).getByRole('button', { name: 'Add page' }).click();
  await openPage(page, name);
}

async function addSection(page: Page, choice: string) {
  await structure(page).getByRole('button', { name: 'Add section' }).click();
  await page.getByRole('button', { name: `Add ${choice}` }).click();
  await expect(inspector(page)).toBeVisible();
}

async function selectComposition(page: Page) {
  await structure(page).getByRole('button', { name: 'Composition', exact: true }).first().click();
  await expect(inspector(page)).toBeVisible();
}

async function save(page: Page) {
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('span[role="status"]', { hasText: /^Draft saved/ })).toBeVisible();
}

async function publish(page: Page) {
  await page.getByRole('button', { name: 'Send for review' }).click();
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByRole('button', { name: /^Create draft/ })).toBeVisible();
}

/** A visitor's own look at a public page: a browser with nobody signed in. */
async function visit(browser: Browser, url: string, width = 1440) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const visitor = await context.newPage();
  await visitor.goto(url);
  await expect(visitor.locator('[data-marketing-page]').first()).toBeVisible();
  return { visitor, close: () => context.close() };
}

const assembly = (page: Page) => page.locator('[data-motion-stage="assembly"]');

test.describe.serial('Studio visual compositions', () => {
  test('the homepage: its assembly is published, revised, and the earlier revision restored and published again', async ({ page, browser }) => {
    test.setTimeout(300_000);
    const fixture = loadStudioFixture();
    const studio = `/organizations/${fixture.organizationId}/studio/website`;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1440, height: 900 });
    await freshDraft(page, studio);
    await openPage(page, 'Home');

    // The assembly takes the hero's place: the page keeps one main heading.
    await structure(page).getByRole('button', { name: 'Remove Hero' }).click();
    await structure(page).getByRole('button', { name: 'Add section' }).click();
    await shot(page, '01-section-library');
    await page.getByRole('button', { name: 'Add Pieces come together' }).click();
    await expect(inspector(page)).toBeVisible();
    const up = structure(page).getByRole('button', { name: 'Move Composition up' });
    while (await up.isEnabled()) await up.click();

    // A: one piece's shape, a material, the motion and the width.
    await inspector(page).getByRole('button', { name: 'Individual tools', exact: true }).click();
    await inspector(page).getByRole('button', { name: 'Move the bottom edge out' }).click();
    await inspector(page).getByLabel('Top', { exact: true }).fill('#e8d5b0');
    await setRange(inspector(page).getByLabel('Separation', { exact: true }), 0.95);
    await setRange(inspector(page).getByLabel('Widest', { exact: true }), 1600);
    // Scrub the canvas by hand.
    await page.getByRole('switch', { name: 'Hold at a point' }).click();
    await setRange(page.getByLabel('Progress', { exact: true }), 0.4);
    await expect(canvas(page).locator('[data-motion-stage][data-motion-manual]')).toHaveAttribute('style', /--kg-progress:\s*0\.4/);
    await shot(page, '02-homepage-edited-and-scrubbed');
    await save(page);

    const draftA = await workingRevision(fixture.organizationId);
    const [a] = await compositionsOn(draftA, '');
    expect(a!.document.layouts.wide.areas.first).toEqual([6, 0, 3, 3]);
    const porcelain = a!.document.materials.find((material) => material.id === 'porcelain');
    expect(porcelain && !porcelain.ground ? porcelain.light.top : null).toBe('#e8d5b0');
    expect(a!.document.motion.behavior.distance).toBe(0.95);
    expect(a!.document.canvas.maxWidth).toBe(1600);
    const home = (await pagesOf(draftA)).find((entry) => entry.isHome)!;
    expect(home.sections[0]!.kind).toBe('composition');
    expect(home.sections.some((section) => section.kind === 'hero')).toBe(false);

    // Reload: the draft holds every change.
    await page.reload();
    await openPage(page, 'Home');
    await selectComposition(page);
    await expect(page.getByLabel('Widest', { exact: true })).toHaveValue('1600');

    await publish(page);
    const revisionA = await publishedRevision(fixture.organizationId);
    expect(revisionA.id).toBe(draftA);
    let live = await visit(browser, '/', 1920);
    await expect(assembly(live.visitor)).toHaveAttribute('style', /--stage-max:\s*1600px/);
    const markupA = await stageMarkup(assembly(live.visitor));
    // The width boundary, the one main heading and the navigation.
    expect((await assembly(live.visitor).boundingBox())!.width).toBeLessThanOrEqual(1600);
    await expect(live.visitor.locator('h1')).toHaveCount(1);
    await expect(live.visitor.getByRole('navigation').first()).toBeVisible();
    await live.visitor.waitForTimeout(1200);
    await shot(live.visitor, '03-homepage-published-a');
    await live.close();

    // B: another piece's shape and the motion, published over A.
    await page.getByRole('button', { name: /^Create draft/ }).click();
    await openPage(page, 'Home');
    await selectComposition(page);
    await inspector(page).getByRole('button', { name: 'AI and automation', exact: true }).click();
    await inspector(page).getByRole('button', { name: 'Move the bottom edge in' }).click();
    await setRange(inspector(page).getByLabel('Stagger', { exact: true }), 0.4);
    await save(page);
    const draftB = await workingRevision(fixture.organizationId);
    const [b] = await compositionsOn(draftB, '');
    expect(b!.document.layouts.wide.areas.second).toEqual([9, 1, 3, 1]);
    expect(b!.document.motion.behavior.stagger).toBe(0.4);
    expect(b!.document.motion.tracks).not.toEqual(a!.document.motion.tracks);
    await publish(page);
    live = await visit(browser, '/', 1920);
    const markupB = await stageMarkup(assembly(live.visitor));
    expect(markupB).not.toBe(markupA);
    await live.close();

    // Restore A as a draft: the public site keeps B until it is published.
    await page.getByRole('button', { name: 'History' }).click();
    await page.getByRole('button', { name: `Restore revision ${revisionA.number} as a draft` }).click();
    await expect(structure(page).getByRole('button', { name: 'Add section' })).toBeVisible();
    const restored = await workingRevision(fixture.organizationId);
    expect(restored).not.toBe(revisionA.id);
    expect((await compositionsOn(restored, ''))[0]!.document).toEqual(a!.document);
    live = await visit(browser, '/', 1920);
    expect(await stageMarkup(assembly(live.visitor))).toBe(markupB);
    await live.close();

    // Its preview draws A.
    const preview = await page.context().newPage();
    await preview.setViewportSize({ width: 1920, height: 900 });
    await preview.goto(`/preview/${fixture.organizationId}/${restored}`);
    expect(await stageMarkup(assembly(preview))).toBe(markupA);
    await shot(preview, '04-preview-restored-a');
    await preview.close();

    // Published again, `/` reproduces A.
    await publish(page);
    live = await visit(browser, '/', 1920);
    expect(await stageMarkup(assembly(live.visitor))).toBe(markupA);
    await live.close();
    expect(errors).toEqual([]);
  });

  test('the Dialer page: its own page, route and lifecycle, with the Dialer’s own actions', async ({ page, browser }) => {
    test.setTimeout(240_000);
    const fixture = loadStudioFixture();
    const studio = `/organizations/${fixture.organizationId}/studio/website`;
    await page.setViewportSize({ width: 1440, height: 900 });
    const homeBefore = await compositionsOn((await publishedRevision(fixture.organizationId)).id, '');

    // Before GildOps publishes a Dialer page, `/dialer` keeps its code opening.
    let live = await visit(browser, '/dialer');
    await expect(live.visitor.locator('[data-motion-stage]')).toHaveCount(0);
    await expect(live.visitor.getByRole('heading', { level: 1 })).toHaveText('A business phone your team uses in the browser.');
    await live.close();

    await freshDraft(page, studio);
    await addPage(page, 'Dialer');
    await addSection(page, 'One piece returns');
    // The canvas draws the whole Dialer page: the authored opening, then the code-owned rest.
    await expect(canvas(page).locator('[data-motion-stage="repair"]')).toBeVisible();
    await expect(canvas(page).getByRole('heading', { name: 'What it does, call by call' })).toBeVisible();
    await inspector(page).getByRole('button', { name: 'Upper left', exact: true }).click();
    await inspector(page).getByRole('button', { name: 'Move the bottom edge out' }).click();
    await shot(page, '05-dialer-in-studio');
    await save(page);
    await publish(page);

    const published = await publishedRevision(fixture.organizationId);
    const [dialer] = await compositionsOn(published.id, 'dialer');
    expect(dialer!.document.layouts.wide.areas.p1).toEqual([6, 0, 2, 3]);
    // The homepage was not touched.
    expect(await compositionsOn(published.id, '')).toEqual(homeBefore);

    live = await visit(browser, '/dialer');
    const stage = live.visitor.locator('[data-motion-stage="repair"]');
    await expect(stage).toBeVisible();
    await expect(live.visitor.locator('h1')).toHaveCount(1);
    // The Dialer's own actions lead, from its catalogue: a consultation about the Dialer.
    const actions = stage.locator('.vd-actions');
    await expect(actions.getByRole('link', { name: 'Ask about the Dialer' })).toHaveAttribute('href', '/demo?product=dialer');
    await expect(actions.getByRole('link', { name: 'How it differs from the AI receptionist' })).toHaveAttribute('href', '#compare');
    await expect(live.visitor.locator('#compare')).toBeAttached();
    await expect(live.visitor.locator('a[href^="/pricing?product=dialer"]')).toHaveCount(0);
    expect((await stage.boundingBox())!.width).toBeLessThanOrEqual(1440);
    await live.visitor.waitForTimeout(1200);
    await shot(live.visitor, '06-dialer-published');
    await live.close();

    // Edited and published alone: the Dialer changes, the homepage does not.
    await page.getByRole('button', { name: /^Create draft/ }).click();
    await openPage(page, 'Dialer');
    await selectComposition(page);
    await setRange(inspector(page).getByLabel('Separation', { exact: true }), 0.5);
    await save(page);
    await publish(page);
    const next = await publishedRevision(fixture.organizationId);
    expect((await compositionsOn(next.id, 'dialer'))[0]!.document.motion.behavior.distance).toBe(0.5);
    expect(await compositionsOn(next.id, '')).toEqual(homeBefore);

    // Phone width: nothing overflows, and the page keeps its actions.
    live = await visit(browser, '/dialer', 390);
    expect(await live.visitor.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await expect(live.visitor.getByRole('link', { name: 'Ask about the Dialer' }).first()).toBeVisible();
    await shot(live.visitor, '06-dialer-phone');
    await live.close();
  });

  test('templates: instances keep their version, update keeping their own change, and a detached one never follows', async ({ page }) => {
    test.setTimeout(300_000);
    const fixture = loadStudioFixture();
    const studio = `/organizations/${fixture.organizationId}/studio/website`;
    await page.setViewportSize({ width: 1440, height: 900 });
    await freshDraft(page, studio);

    // The Dialer composition becomes a template, version 1.
    await openPage(page, 'Dialer');
    await selectComposition(page);
    await page.getByLabel('New template name').fill('Repair opening');
    await page.getByRole('button', { name: 'Save as template' }).click();
    await expect(page.getByText(/^Repair opening, version 1\./)).toBeVisible();

    // Three instances of version 1, each opening a page of its own.
    for (const name of ['One', 'Two', 'Three']) {
      await addPage(page, name);
      await addSection(page, 'Repair opening');
      await expect(page.getByText(/^Repair opening, version 1\./)).toBeVisible();
    }
    // One overrides a material.
    await openPage(page, 'One');
    await selectComposition(page);
    await inspector(page).getByLabel('Top', { exact: true }).fill('#d9c8a5');
    await expect(page.getByText(/Changed here: materials\./)).toBeVisible();
    // Three changes the gold and becomes version 2.
    await openPage(page, 'Three');
    await selectComposition(page);
    await setRange(inspector(page).getByLabel('Seam width', { exact: true }), 4.5);
    await page.getByRole('button', { name: 'Save as version 2' }).click();
    await expect(page.getByText(/^Repair opening, version 2\.$/)).toBeVisible();
    await save(page);

    let draft = await workingRevision(fixture.organizationId);
    const [one] = await compositionsOn(draft, 'one');
    const [two] = await compositionsOn(draft, 'two');
    expect(one!.source?.version).toBe(1);
    expect(one!.overrides).toEqual(['materials']);
    expect(two!.source?.version).toBe(1);
    expect(two!.overrides).toEqual([]);
    // Version 2 reached neither.
    expect(one!.document.gold.width).not.toBe(4.5);
    expect(two!.document.gold.width).not.toBe(4.5);
    await shot(page, '07-template-version-2');

    // One updates to version 2 and keeps its own material.
    await openPage(page, 'One');
    await selectComposition(page);
    await page.getByRole('button', { name: 'Update to version 2' }).click();
    await expect(page.getByText(/^Repair opening, version 2\. Changed here: materials\./)).toBeVisible();
    // Two is detached.
    await openPage(page, 'Two');
    await selectComposition(page);
    await page.getByRole('button', { name: 'Detach' }).click();
    // Three makes version 3.
    await openPage(page, 'Three');
    await selectComposition(page);
    await setRange(inspector(page).getByLabel('Glow', { exact: true }), 0.2);
    await page.getByRole('button', { name: 'Save as version 3' }).click();
    await expect(page.getByText(/^Repair opening, version 3\.$/)).toBeVisible();
    // The detached one is offered no update: it is nobody's instance now.
    await openPage(page, 'Two');
    await selectComposition(page);
    await expect(page.getByRole('button', { name: /^Update to version/ })).toHaveCount(0);
    await save(page);

    draft = await workingRevision(fixture.organizationId);
    const [oneUpdated] = await compositionsOn(draft, 'one');
    const [twoDetached] = await compositionsOn(draft, 'two');
    expect(oneUpdated!.source?.version).toBe(2);
    expect(oneUpdated!.document.gold.width).toBe(4.5);
    const ownMaterial = oneUpdated!.document.materials.find((material) => material.id === 'porcelain');
    expect(ownMaterial && !ownMaterial.ground ? ownMaterial.light.top : null).toBe('#d9c8a5');
    expect(oneUpdated!.document.gold.glow).not.toBe(0.2);
    expect(twoDetached!.source).toBeNull();
    expect(twoDetached!.document).toEqual(two!.document);

    // Published revisions are reproducible: a later template version changes nothing published.
    await publish(page);
    const published = await publishedRevision(fixture.organizationId);
    const before = await pagesOf(published.id);
    await page.getByRole('button', { name: /^Create draft/ }).click();
    await openPage(page, 'Three');
    await selectComposition(page);
    await setRange(inspector(page).getByLabel('Glow', { exact: true }), 0.9);
    await page.getByRole('button', { name: 'Save as version 4' }).click();
    await expect(page.getByText(/^Repair opening, version 4\.$/)).toBeVisible();
    expect(await pagesOf(published.id)).toEqual(before);
    await discard(page);
  });

  test('an export imports as a separate composition drawn identically, and an invalid import is refused', async ({ page }) => {
    test.setTimeout(240_000);
    const fixture = loadStudioFixture();
    const studio = `/organizations/${fixture.organizationId}/studio/website`;
    await page.setViewportSize({ width: 1440, height: 900 });
    await freshDraft(page, studio);
    await openPage(page, 'Dialer');
    await selectComposition(page);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const file = readFileSync((await (await download).path())!, 'utf8');
    const draft = await workingRevision(fixture.organizationId);
    const [original] = await compositionsOn(draft, 'dialer');
    expect(JSON.parse(file)).toEqual(original!.document);

    // Refused imports add nothing and say why.
    await addPage(page, 'Copy');
    await structure(page).getByRole('button', { name: 'Add section' }).click();
    const library = page.getByRole('dialog');
    const problem = library.locator('p.text-danger');
    for (const [bad, message] of [
      ['{"format":"gildops.visual-document","version":1}', /./],
      [file.replace('"href": "#compare"', '"href": "javascript:alert(1)"'), /./],
      [file.replace('"pageActions": true', '"pageActions": "<button>Buy</button>"'), /./],
      ['not a composition', /./],
    ] as const) {
      await library.getByLabel('Or paste one').fill(bad);
      await library.getByRole('button', { name: 'Import', exact: true }).click();
      await expect(problem).toHaveText(message);
    }
    await library.getByLabel('Import a composition file').setInputFiles({ name: 'big.json', mimeType: 'application/json', buffer: Buffer.alloc(400_000, 32) });
    await expect(problem).toHaveText('This file is too large to be a composition.');
    await shot(page, '08-import-refused');
    await expect(page.getByText('“Copy” has no sections yet.')).toBeVisible();

    // The exported file imports as a separate composition on a page of its own.
    await library.getByLabel('Import a composition file').setInputFiles({ name: 'dialer.json', mimeType: 'application/json', buffer: Buffer.from(file) });
    await expect(inspector(page)).toBeVisible();
    await save(page);
    const [copy] = await compositionsOn(draft, 'copy');
    expect(copy!.id).not.toBe(original!.id);
    expect(copy!.document).toEqual(original!.document);
    expect(copy!.source).toBeNull();

    // Drawn the same: the same markup apart from its id, and the same pixels. The Dialer page's own
    // actions (the page's, not the document's) are set aside.
    const preview = await page.context().newPage();
    await preview.setViewportSize({ width: 1440, height: 900 });
    await preview.emulateMedia({ reducedMotion: 'reduce' });
    const drawn: { markup: string; picture: Buffer }[] = [];
    for (const [slug, section] of [['dialer', original!], ['copy', copy!]] as const) {
      await preview.goto(`/preview/${fixture.organizationId}/${draft}/${slug}`);
      const stage = preview.locator('[data-motion-stage="repair"]');
      await expect(stage).toBeVisible();
      await preview.waitForTimeout(400);
      const markup = (await stageMarkup(stage, section.id)).replace(/<div class="vd-actions">[\s\S]*?<\/div>/, '<div class="vd-actions"></div>');
      drawn.push({ markup, picture: await stage.screenshot({ animations: 'disabled', mask: [stage.locator('.vd-actions')], path: path.join(SHOTS, `09-copy-${slug}.png`) }) });
    }
    expect(drawn[1]!.markup).toBe(drawn[0]!.markup);
    const compared = await pixelDifference(preview, drawn[0]!.picture, drawn[1]!.picture);
    expect(compared.widths[0]).toBe(compared.widths[1]);
    expect(Math.abs(compared.heights[0]! - compared.heights[1]!)).toBeLessThanOrEqual(1);
    expect(compared.share).toBeLessThan(0.005);
    await preview.close();
    await discard(page);
  });

  test('the editor at desktop, tablet and phone widths keeps everything inside the viewport', async ({ page }) => {
    const fixture = loadStudioFixture();
    await page.setViewportSize({ width: 1440, height: 900 });
    await freshDraft(page, `/organizations/${fixture.organizationId}/studio/website`);
    for (const [name, width, height] of [['desktop', 1440, 900], ['tablet', 1024, 768], ['phone', 390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await page.reload();
      const select = canvas(page).getByRole('button', { name: 'Select the Composition section' }).first();
      await expect(select).toBeVisible();
      await select.click();
      await page.waitForTimeout(600);
      await shot(page, `10-editor-${name}`);
      // Inspector fits its own panel: nothing in it is clipped or scrolls sideways.
      if (name !== 'phone') {
        const sideways = await inspector(page).evaluate((element) => { const panel = element.closest('.overflow-y-auto')!; return panel.scrollWidth - panel.clientWidth; });
        expect(sideways, name).toBeLessThanOrEqual(0);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, name).toBeLessThanOrEqual(1);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await discard(page);
  });
});
