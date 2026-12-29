import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Sidebar pointer geometry (ADR-068), on the development fixture `/dev/sidebar`: the real
 * organization shell over a sample business, with no sign-in or database. A screenshot cannot show
 * that a row is clickable, so every check here asks the browser what is under the pointer:
 * `elementFromPoint` across each row's box, real mouse sweeps from above and below, and clicks at
 * coordinates. The defect it guards: on the icon rail an invisible workspace heading, pulled up over
 * the previous workspace's last row, took the pointer (a text cursor and a dead click).
 *
 * Captures and the hit-test record go to the ignored `.artifacts/sidebar-geometry/`.
 */
const ARTIFACTS = path.join(process.cwd(), '.artifacts', 'sidebar-geometry');
const record: Record<string, unknown> = {};
test.beforeAll(() => mkdirSync(ARTIFACTS, { recursive: true }));
test.afterAll(() => writeFileSync(path.join(ARTIFACTS, 'hit-tests.json'), JSON.stringify(record, null, 2)));
// The fixture sets its own widths; one project runs it. Real sweeps are slow, so each test has room.
test.beforeEach(async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'sets its own viewports');
  test.setTimeout(300_000);
  // These checks are about the icon rail, which is this browser's choice rather than the default (ADR-081).
  await page.context().addCookies([{ name: 'sidebar_closed', value: 'icons', domain: new URL(testInfo.project.use.baseURL ?? 'http://localhost').hostname, path: '/' }]);
  // One listener for the whole page: every mouse move, what it landed on and what it hovered.
  await page.addInitScript(() => {
    const state = window as unknown as { __moves: unknown[] };
    state.__moves = [];
    document.addEventListener('mousemove', (event) => {
      const target = event.target as Element;
      state.__moves.push({ y: event.clientY, on: target.closest('a[href],button')?.textContent?.trim() ?? null, hovered: document.querySelector('[data-slot=sidebar-menu-button]:hover')?.textContent?.trim() ?? null, cursor: getComputedStyle(target).cursor });
    }, { capture: true });
  });
});

type Move = { y: number; on: string | null; hovered: string | null; cursor: string };

const groups = (page: Page) => page.locator('[data-continuous-group]');
const rows = (scope: Locator) => scope.locator('[data-slot=sidebar-menu-button]');

async function open(page: Page, query: string, width: number, height = 900) {
  await page.setViewportSize({ width, height });
  await page.goto(`/dev/sidebar?${query}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Sidebar fixture' })).toBeVisible();
  // A phone draws the sidebar only inside its Menu sheet.
  if (width >= 768) await expect(page.locator('[data-slot=sidebar-menu-button]').first()).toBeVisible();
}

async function setRail(page: Page, collapsed: boolean) {
  const sidebar = page.locator('[data-slot=sidebar][data-state]');
  if ((await sidebar.getAttribute('data-state')) !== (collapsed ? 'collapsed' : 'expanded')) await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
  await expect(sidebar).toHaveAttribute('data-state', collapsed ? 'collapsed' : 'expanded');
  await page.waitForTimeout(250); // the width transition
}

/** What `elementFromPoint` finds at each sampled point of `row`, and whether it is that row. */
async function sampleRow(row: Locator) {
  return row.evaluate((button) => {
    const r = button.getBoundingClientRect();
    const icon = button.querySelector('svg')?.getBoundingClientRect();
    const label = button.querySelector('span')?.getBoundingClientRect();
    const mid = r.left + Math.min(r.width / 2, 18);
    const points: Record<string, [number, number] | null> = {
      top: [mid, r.top + 1], center: [mid, r.top + r.height / 2],
      bottom8: [mid, r.bottom - 8], bottom4: [mid, r.bottom - 4], bottom2: [mid, r.bottom - 2],
      icon: icon ? [icon.left + icon.width / 2, icon.top + icon.height / 2] : null,
      iconBottom: icon ? [icon.left + icon.width / 2, r.bottom - 2] : null,
      text: label && label.width > 0 ? [label.left + 4, r.top + r.height / 2] : null,
      blank: [r.right - 4, r.top + r.height / 2],
    };
    const out: Record<string, { ok: boolean; element: string; cursor: string; pointerEvents: string; stack: string[] }> = {};
    for (const [name, point] of Object.entries(points)) {
      if (!point) continue;
      const hit = document.elementFromPoint(point[0], point[1]);
      const style = hit ? getComputedStyle(hit) : null;
      out[name] = {
        ok: hit?.closest('a[href],button') === button,
        element: hit ? `${hit.tagName.toLowerCase()}[${hit.getAttribute('data-slot') ?? ''}]` : 'none',
        cursor: style?.cursor ?? '',
        pointerEvents: style?.pointerEvents ?? '',
        stack: document.elementsFromPoint(point[0], point[1]).slice(0, 3).map((e) => `${e.tagName.toLowerCase()}[${e.getAttribute('data-slot') ?? ''}]`),
      };
    }
    return { rect: [r.top, r.bottom, r.left, r.right], points: out };
  });
}

/** Real mouse movement into `row` from above and below, slow and fast: every event inside it lands on it and hovers it. */
async function sweepRow(page: Page, row: Locator) {
  const box = (await row.boundingBox())!;
  const name = (await row.textContent())!.trim();
  const x = box.x + Math.min(box.width / 2, 18);
  const wrong: string[] = [];
  for (const [label, from, to, steps] of [
    ['from below, slow', box.y + box.height + 30, box.y + 1, 50],
    ['from below, fast', box.y + box.height + 30, box.y + 1, 3],
    ['from above, slow', box.y - 20, box.y + box.height - 1, 50],
    ['from above, fast', box.y - 20, box.y + box.height - 1, 3],
  ] as const) {
    await page.mouse.move(x, from);
    await page.evaluate(() => { (window as unknown as { __moves: unknown[] }).__moves = []; });
    await page.mouse.move(x, to, { steps });
    const moves = await page.evaluate(() => (window as unknown as { __moves: Move[] }).__moves);
    // Whole pixels strictly inside the row: `clientY` is rounded, so its last pixel row is excluded.
    for (const move of moves.filter((m) => m.y >= Math.ceil(box.y) && m.y <= Math.floor(box.y + box.height) - 2)) {
      if (move.on !== name || move.hovered !== name || move.cursor !== 'pointer') wrong.push(`${label} y=${move.y}: on=${move.on} hovered=${move.hovered} cursor=${move.cursor}`);
    }
  }
  return wrong;
}

/** A click at a coordinate near the row's bottom edge activates that row's own link (navigation is held, so the fixture stays). */
async function clickNearBottom(page: Page, row: Locator) {
  const box = (await row.boundingBox())!;
  const href = await row.getAttribute('href');
  await page.evaluate(() => {
    document.addEventListener('click', (event) => {
      const link = (event.target as Element).closest('a[href]');
      (window as unknown as { __clicked: string | null }).__clicked = link?.getAttribute('href') ?? null;
      event.preventDefault();
    }, { capture: true, once: true });
  });
  await page.mouse.click(box.x + Math.min(box.width / 2, 18), box.y + box.height - 2);
  expect(await page.evaluate(() => (window as unknown as { __clicked: string | null }).__clicked)).toBe(href);
}

/** Every last row before a workspace break: sampled points, real sweeps and a coordinate click. */
async function checkBreaks(page: Page, key: string, afterClick?: () => Promise<void>) {
  const count = await groups(page).count();
  expect(count).toBeGreaterThan(3);
  const results: Record<string, unknown> = {};
  for (let index = 0; index < count - 1; index++) {
    const row = rows(groups(page).nth(index)).last();
    await row.scrollIntoViewIfNeeded();
    const name = (await row.textContent())!.trim();
    const samples = await sampleRow(row);
    const failing = Object.entries(samples.points).filter(([, point]) => !point.ok || point.cursor !== 'pointer');
    const sweeps = await sweepRow(page, row);
    results[name] = { rect: samples.rect, failing: Object.fromEntries(failing), sweeps };
    expect(failing, `${key}: ${name} sampled points`).toEqual([]);
    expect(sweeps, `${key}: ${name} sweeps`).toEqual([]);
    await clickNearBottom(page, row);
    await afterClick?.();
  }
  record[key] = results;
}

test('the last destination before every workspace break is clickable across its whole box', async ({ page }) => {
  for (const width of [1280, 1440, 1720]) {
    await open(page, 'layout=continuous', width);
    await setRail(page, false);
    await checkBreaks(page, `expanded ${width}`);
    await setRail(page, true);
    await checkBreaks(page, `collapsed ${width}`);
    if (width === 1440) {
      await page.screenshot({ path: path.join(ARTIFACTS, `collapsed-continuous-${width}.png`) });
      await setRail(page, false);
      await groups(page).nth(1).scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(ARTIFACTS, `expanded-continuous-${width}.png`) });
    }
  }
});

test('compact and comfortable density, light and dark, keep the same hit areas', async ({ page }) => {
  for (const query of ['density=compact', 'density=comfortable&scheme=dark', 'density=compact&scheme=dark']) {
    await open(page, `layout=continuous&${query}`, 1440);
    await setRail(page, true);
    await checkBreaks(page, `collapsed 1440 ${query}`);
    await setRail(page, false);
    await checkBreaks(page, `expanded 1440 ${query}`);
  }
});

test('the tablet rail and its overlay, and the phone Menu', async ({ page }) => {
  await open(page, 'layout=continuous', 768, 1024);
  await expect(page.locator('[data-slot=sidebar][data-state]')).toHaveAttribute('data-state', 'collapsed');
  await checkBreaks(page, 'tablet rail 768');
  await page.getByRole('button', { name: 'Toggle Sidebar' }).first().click();
  await expect(page.locator('[data-slot=sidebar][data-state]')).toHaveAttribute('data-state', 'expanded');
  await page.waitForTimeout(250);
  await checkBreaks(page, 'tablet overlay 768');

  await open(page, 'layout=continuous', 390, 844);
  // Choosing a destination closes the phone Menu, so it is opened again for the next row.
  const openMenu = async () => {
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.waitForTimeout(400);
  };
  await openMenu();
  await page.screenshot({ path: path.join(ARTIFACTS, 'phone-menu-390.png') });
  await checkBreaks(page, 'phone menu 390', async () => {
    await expect(page.getByRole('dialog')).toBeHidden();
    await openMenu();
  });
});

test('headings stay plain, named and out of the way; the rail separates groups with a rule', async ({ page }) => {
  await open(page, 'layout=continuous', 1440);
  await setRail(page, false);
  const first = groups(page).first();
  const name = (await first.locator('h2').textContent())!.trim();
  // The group keeps its accessible name from its heading, in both states.
  await expect(page.getByRole('group', { name })).toBeVisible();
  const heading = first.locator('h2');
  await expect(heading).toBeVisible();
  expect(await heading.evaluate((h) => h.closest('a,button') === null && getComputedStyle(h).pointerEvents !== 'none')).toBe(true);
  // Expanded: heading, a small gap, the rows; the next heading after the same space every time.
  const spacing = await groups(page).evaluateAll((all) => all.map((group) => {
    const heading = group.querySelector('h2')!.getBoundingClientRect();
    const firstRow = group.querySelector('[data-slot=sidebar-menu-button]')!.getBoundingClientRect();
    return { top: Math.round(heading.top - group.getBoundingClientRect().top), gap: Math.round(firstRow.top - heading.bottom) };
  }));
  expect(new Set(spacing.map((s) => `${s.top}/${s.gap}`)).size).toBe(1);

  await setRail(page, true);
  await expect(page.getByRole('group', { name })).toBeAttached();
  const rail = await groups(page).evaluateAll((all) => all.slice(1).map((group) => {
    const previous = group.previousElementSibling!.querySelectorAll('[data-slot=sidebar-menu-button]');
    const above = previous[previous.length - 1]?.getBoundingClientRect();
    const box = group.getBoundingClientRect();
    const firstRow = group.querySelector('[data-slot=sidebar-menu-button]')!.getBoundingClientRect();
    const h2 = group.querySelector('h2')!;
    const hb = h2.getBoundingClientRect();
    const style = getComputedStyle(group);
    return {
      rule: style.borderTopWidth,
      above: above ? Math.round(box.top - above.bottom) : null,
      below: Math.round(firstRow.top - (box.top + parseFloat(style.borderTopWidth))),
      // The hidden heading has no box to take the pointer.
      headingArea: hb.width * hb.height,
      headingHit: document.elementFromPoint(hb.left + hb.width / 2, hb.top + hb.height / 2) === h2,
    };
  }));
  for (const separator of rail) {
    expect(separator.rule).toBe('1px');
    expect(separator.above).toBe(separator.below);
    expect(separator.above).toBeGreaterThan(0);
    expect(separator.headingArea).toBeLessThanOrEqual(1);
    expect(separator.headingHit).toBe(false);
  }
});

test('hover and the selected style never move a row', async ({ page }) => {
  await open(page, 'layout=continuous', 1440);
  for (const collapsed of [false, true]) {
    await setRail(page, collapsed);
    const geometry = () => rows(page.locator('nav').first()).evaluateAll((all) => all.map((row) => { const r = row.getBoundingClientRect(); return [r.top, r.height, r.width]; }));
    const before = await geometry();
    const row = rows(groups(page).nth(1)).last();
    await row.hover();
    expect(await geometry()).toEqual(before);
    await row.evaluate((element) => element.setAttribute('data-active', 'true'));
    expect(await geometry()).toEqual(before);
    await row.evaluate((element) => element.setAttribute('data-active', 'false'));
  }
});

test('the sidebar scrolls without moving hit areas off their rows', async ({ page }) => {
  await open(page, 'layout=continuous', 1440, 700);
  for (const collapsed of [false, true]) {
    await setRail(page, collapsed);
    const content = page.locator('[data-slot=sidebar-content]');
    await expect(content).toHaveAttribute('data-scrollbar', 'slim');
    await content.evaluate((element) => { element.scrollTop = Math.round(element.scrollHeight / 3) + 7; });
    const row = rows(groups(page).nth(3)).last();
    await row.scrollIntoViewIfNeeded();
    expect(await sweepRow(page, row)).toEqual([]);
    expect(Object.values((await sampleRow(row)).points).every((point) => point.ok)).toBe(true);
    await clickNearBottom(page, row);
  }
});

test('a drawer collapses the sidebar for its time only, and the rail stays clickable meanwhile', async ({ page }) => {
  await open(page, 'layout=continuous', 1440);
  await setRail(page, false);
  await page.getByRole('button', { name: 'Open record' }).click();
  await expect(page.getByRole('heading', { name: 'Sample record' })).toBeVisible();
  const sidebar = page.locator('[data-slot=sidebar][data-state]');
  await expect(sidebar).toHaveAttribute('data-state', 'collapsed');
  await page.waitForTimeout(250);
  await checkBreaks(page, 'drawer hold 1440');
  await page.screenshot({ path: path.join(ARTIFACTS, 'record-inspector-1440.png') });
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Sample record' })).toBeHidden();
  await expect(sidebar).toHaveAttribute('data-state', 'expanded');
  // The temporary collapse never wrote the person's own preference.
  expect((await page.context().cookies()).find((cookie) => cookie.name === 'sidebar_state')).toBeUndefined();
  await page.waitForTimeout(250);
  await checkBreaks(page, 'after drawer 1440');
});

test('keyboard order runs from one workspace to the next, past the headings', async ({ page }) => {
  await open(page, 'layout=continuous', 1440);
  for (const collapsed of [false, true]) {
    await setRail(page, collapsed);
    const last = rows(groups(page).first()).last();
    const next = rows(groups(page).nth(1)).first();
    await last.focus();
    await page.keyboard.press('Tab');
    await expect(next).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(last).toBeFocused();
  }
});

test('the account menu holds no layout choice; Settings owns it', async ({ page }) => {
  await open(page, 'layout=continuous', 1440);
  await setRail(page, false);
  await page.getByRole('button', { name: /Sample operator/ }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
  await expect(menu.getByRole('menuitemradio')).toHaveCount(0);
  await expect(menu).not.toContainText(/layout|destination|workspace/i);
  await page.screenshot({ path: path.join(ARTIFACTS, 'account-menu-1440.png') });
});

test('the other layouts keep whole rows clickable on the rail', async ({ page }) => {
  for (const layout of ['contextual', 'unified']) {
    await open(page, `layout=${layout}`, 1440);
    for (const collapsed of [false, true]) {
      await setRail(page, collapsed);
      const all = rows(page.locator('nav').first());
      const count = await all.count();
      for (let index = 0; index < count; index++) {
        const row = all.nth(index);
        if (!(await row.isVisible())) continue;
        const failing = Object.entries((await sampleRow(row)).points).filter(([, point]) => !point.ok);
        expect(failing, `${layout} ${collapsed ? 'collapsed' : 'expanded'} ${(await row.textContent())?.trim()}`).toEqual([]);
      }
    }
  }
});

test('Personal Settings › Sidebar navigation shows the saved choices, and the server draws the same layout', async ({ page, request }) => {
  for (const [query, chosenDefault, browser, drawn] of [
    ['settings=1', 'All destinations', 'Use account default', 'continuous'],
    ['settings=1&default=contextual', 'One workspace at a time', 'Use account default', 'contextual'],
    ['settings=1&default=contextual&layout=continuous', 'One workspace at a time', 'All destinations', 'continuous'],
    ['settings=1&default=unified&layout=contextual', 'Keep workspaces visible', 'One workspace at a time', 'contextual'],
  ] as const) {
    // Server rendering resolves the same layout the page then hydrates.
    expect(await (await request.get(`/dev/sidebar?${query}`)).text()).toContain(`data-navigation-layout="${drawn}"`);
    await open(page, query, 1440);
    await expect(page.locator('[data-slot=sidebar] nav').first()).toHaveAttribute('data-navigation-layout', drawn);
    const section = page.getByRole('region', { name: 'Sidebar navigation' });
    await expect(section.getByRole('heading', { level: 2, name: 'Sidebar navigation' })).toBeVisible();
    const defaults = section.getByRole('group', { name: 'Default navigation' });
    await expect(defaults.getByRole('radio')).toHaveCount(3);
    await expect(defaults.getByRole('radio', { name: chosenDefault })).toBeChecked();
    await expect(section.getByRole('combobox', { name: 'This browser' })).toContainText(browser);
    await expect(section).not.toContainText(/contextual|unified|continuous|Layout in this browser|Use my default/);
  }
  for (const [width, scheme] of [[1440, 'light'], [1440, 'dark'], [390, 'light']] as const) {
    await open(page, `settings=1&scheme=${scheme}`, width);
    const section = page.getByRole('region', { name: 'Sidebar navigation' });
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({ path: path.join(ARTIFACTS, `settings-sidebar-navigation-${width}-${scheme}.png`) });
  }
});

test('captures: every width, both schemes, both densities, expanded and on the rail', async ({ page }) => {
  for (const width of [390, 768, 1280, 1440, 1720]) {
    for (const query of ['scheme=light', 'scheme=dark&density=compact']) {
      await open(page, `layout=continuous&${query}`, width);
      if (width === 390) {
        await page.getByRole('button', { name: 'Menu' }).click();
        await page.waitForTimeout(400);
        await page.screenshot({ path: path.join(ARTIFACTS, `continuous-${width}-${query.replace(/[=&]/g, '-')}-menu.png`) });
        continue;
      }
      for (const collapsed of width === 768 ? [true] : [false, true]) {
        await setRail(page, collapsed);
        await groups(page).nth(2).scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(ARTIFACTS, `continuous-${width}-${query.replace(/[=&]/g, '-')}-${collapsed ? 'rail' : 'expanded'}.png`) });
      }
    }
  }
});

test('a hidden sidebar stays put while the page slides over it, with the same rows', async ({ page }) => {
  await page.context().clearCookies({ name: 'sidebar_closed' });
  await open(page, '', 1440);
  const at = () => page.evaluate(() => {
    const hit = document.elementFromPoint(120, 300)!;
    return { sidebar: document.querySelector('[data-slot=sidebar-container]')!.getBoundingClientRect().left, page: document.querySelector('main')!.getBoundingClientRect().left, under: hit.closest('main') ? 'page' : 'sidebar', rows: document.querySelectorAll('[data-slot=sidebar-menu-button]').length };
  });
  const shown = await at();
  expect(shown).toMatchObject({ sidebar: 0, under: 'sidebar' });
  await page.locator('main header').getByRole('button', { name: 'Toggle Sidebar' }).click();
  await expect.poll(async () => (await at()).page).toBe(0);
  expect(await at()).toEqual({ sidebar: 0, page: 0, under: 'page', rows: shown.rows });
  await page.locator('main header').getByRole('button', { name: 'Toggle Sidebar' }).click();
  await expect.poll(at).toEqual(shown);
});
