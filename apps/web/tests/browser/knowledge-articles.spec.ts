import { randomUUID } from 'node:crypto';
import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import type { Db } from '../../lib/db/types';
import { createFixtureAccount } from './fixture-account';
import { foundBusiness } from '../support/founding';
import { createRole } from '../../lib/domain/tenancy/roles';
import { addMember } from '../../lib/domain/tenancy/members';

/**
 * Help and organization Knowledge in a real browser (ADR-069), on businesses this spec founds:
 * Help search and navigation; an article's whole lifecycle as a writer and publisher sees it; a
 * read-only member who never receives draft text in any response; a second session's stale save;
 * another business that cannot open the article by any address; and archive.
 *
 * Runs in the standalone config: `--project knowledge`.
 */
const password = `pw-${randomUUID()}`;
const run = randomUUID().slice(0, 8);
// Words that exist only in a draft. HIDDEN is never typed by the reader, so no response can carry
// it as an echo of their own search.
const DRAFT_WORD = `zebra${run}draft`;
const HIDDEN = `kiwi${run}hidden`;
const TITLE = `Procédure de mise en service ${run}`;
const BODY = `Cette procédure décrit chaque étape.\n\n## Avant le premier appel\n\n1. Vérifiez le **périmètre signé**.\n2. Créez le client dans le CRM.\n\n## Références\n\n- Consultez le [guide](https://example.com/guide).`;

let ownerEmail: string, readerEmail: string, outsiderEmail: string;
let org: string, otherOrg: string;

test.describe.serial('Help and Knowledge articles', () => {
  test.beforeAll(async () => {
    test.setTimeout(120_000);
    const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
    [ownerEmail, readerEmail, outsiderEmail] = ['owner', 'reader', 'outsider'].map((label) => `knowledge-${label}-${run}@example.test`);
    for (const email of [ownerEmail, readerEmail, outsiderEmail]) {
      const created = await createFixtureAccount(admin, { email, password });
      if (created.error) throw created.error;
    }
    org = await foundBusiness({ ownerEmail, name: `Knowledge browser ${run}`, currency: 'CAD', timezone: 'America/Toronto', displayName: 'Morgan Lee' });
    otherOrg = await foundBusiness({ ownerEmail: outsiderEmail, name: `Other knowledge browser ${run}`, currency: 'CAD' });
    const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } }) as Db;
    const login = await db.auth.signInWithPassword({ email: ownerEmail, password });
    if (login.error) throw login.error;
    const readerRole = await createRole(db, { organizationId: org, name: 'Knowledge reader', capabilities: ['knowledge.read'] });
    await addMember(db, { organizationId: org, email: readerEmail, displayName: 'Riley Chen', roleId: readerRole });
  });

  const contexts: BrowserContext[] = [];
  test.afterEach(async () => {
    await Promise.all(contexts.splice(0).map((context) => context.close()));
  });

  async function signIn(browser: Browser, email: string, next: string): Promise<Page> {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    contexts.push(context);
    const page = await context.newPage();
    await page.goto(`/login?next=${encodeURIComponent(next)}`);
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL((url) => url.pathname === next);
    return page;
  }
  // Positive checks read the page's main region: while a page streams, React keeps a hidden copy of it
  // outside main, which would make the same text match twice. Absence checks stay page-wide.
  const notFound = (page: Page) => expect(page.getByRole('main').getByText('This page does not exist')).toBeVisible();
  const knowledge = () => `/organizations/${org}/library/knowledge`;
  let articlePath = '';

  test('Help: search, one empty state, article trail and the gated Open action', async ({ browser }) => {
    const page = await signIn(browser, ownerEmail, `/organizations/${org}/help`);
    await expect(page.getByRole('heading', { name: 'Help & documentation', exact: true })).toBeVisible();
    const search = page.getByRole('searchbox', { name: 'Search help' });
    await search.fill('callback');
    await expect(page.getByRole('status')).toContainText('match');
    await search.fill(`qwxyz${run}`);
    await expect(page.getByRole('status')).toContainText(`Nothing in Help matches “qwxyz${run}”`);
    await expect(page.getByText(/articles? match/)).toHaveCount(0);
    await search.fill('knowledge articles');
    await page.getByRole('link', { name: /^Knowledge articles/ }).click();
    await page.waitForURL(/\/help\/knowledge-articles$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Knowledge articles' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'breadcrumb' }).getByRole('link', { name: 'Help' })).toHaveAttribute('href', `/organizations/${org}/help`);
    await expect(page.getByRole('link', { name: 'Open Knowledge' })).toHaveAttribute('href', `/organizations/${org}/library/knowledge`);
    // Below tablet width the phone's Up control cannot name Help, so the article links back itself.
    await expect(page.getByRole('link', { name: 'All help articles' })).toHaveCount(0);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole('link', { name: 'All help articles' })).toHaveAttribute('href', `/organizations/${org}/help`);
    // An article about a feature this business does not have offers no way into it.
    await page.goto(`/organizations/${org}/help/callbacks`);
    await expect(page.getByRole('heading', { level: 1, name: 'Schedule and work callbacks' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open Dialer' })).toHaveCount(0);
  });

  test('a writer creates, saves and publishes; a reader then reads only what is published', async ({ browser }) => {
    test.setTimeout(180_000);
    const owner = await signIn(browser, ownerEmail, knowledge());
    await owner.getByRole('link', { name: 'New article' }).click();
    await owner.getByRole('textbox', { name: 'Title' }).fill(TITLE);
    await owner.getByRole('textbox', { name: 'Category' }).fill('Mise en service');
    await owner.getByRole('textbox', { name: /Body/ }).fill(BODY);
    await expect(owner.getByText('Unsaved changes')).toBeVisible();
    await owner.getByRole('tab', { name: 'Preview' }).click();
    await expect(owner.getByRole('region', { name: 'Preview' }).getByRole('heading', { name: 'Avant le premier appel' })).toBeVisible();
    await owner.getByRole('button', { name: 'Save draft' }).click();
    await owner.waitForURL(/\/edit$/);
    await expect(owner.getByText('Draft saved.')).toBeVisible();
    articlePath = new URL(owner.url()).pathname.replace(/\/edit$/, '');

    const reader = await signIn(browser, readerEmail, knowledge());
    await reader.goto(articlePath);
    await notFound(reader);

    await owner.getByRole('button', { name: 'Publish' }).click();
    await owner.waitForURL((url) => url.pathname === articlePath);
    await expect(owner.getByText('Article published.')).toBeVisible();
    await expect(owner.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();

    // Draft changes on the published article.
    await owner.goto(`${articlePath}/edit`);
    await owner.getByRole('textbox', { name: /Body/ }).fill(`${BODY}\n\nAjoutez ${DRAFT_WORD} puis ${HIDDEN}.`);
    await owner.getByRole('textbox', { name: /Change note/ }).fill('Étape de code');
    await owner.getByRole('button', { name: 'Save draft' }).click();
    await expect(owner.getByText('Draft saved.')).toBeVisible();
    await owner.goto(articlePath);
    await expect(owner.getByRole('main').getByText('Published · draft changes')).toBeVisible();

    const responses: string[] = [];
    reader.on('response', async (response) => {
      if (/text|json|javascript|x-component/.test(response.headers()['content-type'] ?? '')) responses.push(await response.text().catch(() => ''));
    });
    await reader.goto(articlePath);
    await expect(reader.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
    await expect(reader.getByText(DRAFT_WORD)).toHaveCount(0);
    await expect(reader.getByRole('link', { name: /^(Edit|Edit draft|History)$/ })).toHaveCount(0);
    await expect(reader.getByRole('button', { name: /^(Publish|Archive)$/ })).toHaveCount(0);
    await reader.goto(`${knowledge()}?q=${DRAFT_WORD}`);
    await expect(reader.locator(`main a[href="${articlePath}"]`)).toHaveCount(0);
    await reader.goto(`${knowledge()}?q=${encodeURIComponent('périmètre')}`);
    await expect(reader.locator(`main a[href="${articlePath}"]`)).toHaveCount(1);
    await reader.locator(`main a[href="${articlePath}"]`).hover();
    for (const path of [`${articlePath}/edit`, `${articlePath}/history`, `${knowledge()}/new`]) {
      await reader.goto(path);
      await notFound(reader);
    }
    expect(responses.length).toBeGreaterThan(5);
    expect(responses.filter((body) => body.includes(HIDDEN))).toEqual([]);

    // Publishing the second revision reaches the reader; the same check now sees the word.
    await owner.goto(`${articlePath}/edit`);
    await owner.getByRole('button', { name: 'Publish' }).click();
    await owner.waitForURL((url) => url.pathname === articlePath);
    await reader.goto(articlePath);
    await expect(reader.getByRole('main').getByText(DRAFT_WORD)).toBeVisible();
    expect(responses.some((body) => body.includes(HIDDEN))).toBe(true);
  });

  test('restoring revision one makes a draft, keeps revision two published, and publishes as revision three', async ({ browser }) => {
    test.setTimeout(120_000);
    const owner = await signIn(browser, ownerEmail, `${articlePath}/history`);
    await owner.getByRole('link', { name: /^Revision 1:/ }).click();
    await owner.waitForURL(/revision=/);
    await owner.getByRole('button', { name: 'Restore revision 1 as draft' }).click();
    await owner.waitForURL(/\/edit$/);
    await expect(owner.getByText('Revision restored as a draft.')).toBeVisible();
    await expect(owner.getByRole('textbox', { name: /Body/ })).not.toHaveValue(new RegExp(DRAFT_WORD));
    const reader = await signIn(browser, readerEmail, articlePath);
    await expect(reader.getByRole('main').getByText(DRAFT_WORD)).toBeVisible();
    await owner.getByRole('button', { name: 'Publish' }).click();
    await owner.waitForURL((url) => url.pathname === articlePath);
    await reader.reload();
    await expect(reader.getByText(DRAFT_WORD)).toHaveCount(0);
    await owner.goto(`${articlePath}/history`);
    const revisions = owner.getByRole('list', { name: 'Revisions' }).getByRole('link');
    await expect(revisions).toHaveCount(3);
    await expect(revisions.first()).toContainText('Revision 3');
    await expect(revisions.first()).toContainText('Restored from revision 1');
  });

  test('a second session’s save wins; the stale save is refused and keeps what was typed', async ({ browser }) => {
    const first = await signIn(browser, ownerEmail, `${articlePath}/edit`);
    const second = await signIn(browser, ownerEmail, `${articlePath}/edit`);
    await second.getByRole('textbox', { name: 'Summary' }).fill('Saved first elsewhere.');
    await second.getByRole('button', { name: 'Save draft' }).click();
    await expect(second.getByText('Draft saved.')).toBeVisible();
    await first.getByRole('textbox', { name: 'Summary' }).fill('Typed in the stale session.');
    await first.getByRole('button', { name: 'Save draft' }).click();
    await expect(first.getByRole('alert').filter({ hasText: 'Someone else changed this article.' })).toBeVisible();
    await expect(first.getByRole('textbox', { name: 'Summary' })).toHaveValue('Typed in the stale session.');
    await expect(first.getByRole('link', { name: 'Reload the latest version' })).toBeVisible();
    await first.getByRole('button', { name: 'Publish' }).click();
    await expect(first).toHaveURL(/\/edit$/);
    await expect(first.getByRole('textbox', { name: 'Summary' })).toHaveValue('Typed in the stale session.');
  });

  test('another business cannot open the article by its address or its id', async ({ browser }) => {
    const outsider = await signIn(browser, outsiderEmail, `/organizations/${otherOrg}/library/knowledge`);
    const articleId = articlePath.split('/').pop()!;
    for (const path of [articlePath, `${articlePath}/history`, `/organizations/${otherOrg}/library/knowledge/${articleId}`, `/organizations/${otherOrg}/library/knowledge/${articleId}/edit`]) {
      await outsider.goto(path);
      await expect(outsider.getByText(TITLE)).toHaveCount(0);
    }
    await outsider.goto(`/organizations/${otherOrg}/library/knowledge?q=${encodeURIComponent('périmètre')}`);
    await expect(outsider.getByText(TITLE)).toHaveCount(0);
  });

  test('archiving removes the article from readers and the default list; the Archived filter keeps it', async ({ browser }) => {
    const owner = await signIn(browser, ownerEmail, articlePath);
    await owner.getByRole('button', { name: 'Archive' }).click();
    await owner.getByRole('button', { name: 'Archive article' }).click();
    await expect(owner.getByText('Article archived.')).toBeVisible();
    const reader = await signIn(browser, readerEmail, knowledge());
    await expect(reader.locator(`main a[href="${articlePath}"]`)).toHaveCount(0);
    await reader.goto(articlePath);
    await notFound(reader);
    await owner.goto(knowledge());
    await expect(owner.locator(`main a[href="${articlePath}"]`)).toHaveCount(0);
    await owner.goto(`${knowledge()}?status=archived`);
    await expect(owner.locator(`main a[href="${articlePath}"]`)).toHaveCount(1);
    await owner.goto(articlePath);
    await owner.getByRole('button', { name: 'Restore from archive' }).click();
    await expect(owner.getByText('Article restored from the archive.')).toBeVisible();
    await reader.goto(articlePath);
    await expect(reader.getByRole('heading', { level: 1, name: TITLE })).toBeVisible();
  });
});
