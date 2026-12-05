import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Composition ownership (`docs/ui-system.md` → Page identity, Navigation vs actions; AGENTS.md → UI
 * rules). Studio Home drifted because nothing stopped a feature from building its own dashboard
 * frame, its own status pill and its own destinations: each check here names one shared owner and
 * fails when a feature redefines it.
 */
const WEB = fileURLToPath(new URL('../../../', import.meta.url));
const read = (file: string) => readFileSync(join(WEB, file), 'utf8');
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(WEB, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(WEB, rel)).isDirectory()) walk(rel, out);
    else if (/\.tsx?$/.test(name)) out.push(rel);
  }
  return out;
}
const SOURCES = [...walk('features'), ...walk('app')].filter((file) => !/\/(tests?|e2e)\//.test(file));

describe('workspace dashboards', () => {
  const HOMES = SOURCES.filter((file) => /^features\/[^/]+\/home\/[^/]+-home\.tsx$/.test(file) || file === 'features/studio/studio-home.tsx');

  it('are composed by WorkspaceHome, which takes the location from the resolver', () => {
    expect(HOMES.length).toBeGreaterThanOrEqual(5);
    for (const file of HOMES) {
      const source = read(file);
      expect(source, file).toMatch(/<WorkspaceHome\b/);
      // The workspace bar already names a workspace's Dashboard (ADR-047): no title of its own, and no second frame.
      expect(source, file).not.toMatch(/<WorkspaceHome\b[^>]*\btitle=/);
      expect(source, file).not.toMatch(/<(PageHeader|AppPage)\b/);
    }
  });

  it('set the dashboard frame only through WorkspaceHome, or a multi-view workspace whose Dashboard view uses the resolver', () => {
    const MULTI_VIEW = new Set(['features/support/workspace.tsx', 'features/marketing/workspace.tsx']);
    // The organization Home is not a workspace: its greeting is visible content (ui-system → Page location contract).
    const ORGANIZATION_HOME = 'features/home/home-dashboard.tsx';
    for (const file of SOURCES.filter((candidate) => /data-dashboard-page/.test(read(candidate)))) {
      if (file === ORGANIZATION_HOME) continue;
      expect(MULTI_VIEW.has(file), `${file} draws its own dashboard frame; use WorkspaceHome`).toBe(true);
      expect(read(file), file).toMatch(/view === ["']home["'] \? \{ location: \{\} \}/);
    }
  });
});

describe('status presentation', () => {
  it('uses the shared Badge or StatePill, not a pill re-drawn in a feature', () => {
    const local = SOURCES.filter((file) => /rounded-full bg-secondary px-2 py-0\.5 text-xs/.test(read(file)));
    expect(local).toEqual([]);
  });
});

describe('navigation that preserves intent', () => {
  it('opens Studio destinations from one owner', () => {
    for (const file of SOURCES.filter((candidate) => candidate.startsWith('features/studio/') && candidate !== 'features/studio/studio-destinations.ts')) {
      expect(read(file), file).not.toMatch(/work\/configuration|settings\/(features|domains#booking)/);
    }
  });

  it('never sends a booking entry point to Work types without the booking view', () => {
    const offenders = SOURCES.flatMap((file) => read(file).split('\n').map((line, index) => ({ file, line, index })))
      .filter(({ line }) => /work\/configuration/.test(line) && /\bbook/i.test(line) && !/tab=booking|\['tab', 'booking'\]|&tab=booking/.test(line))
      .map(({ file, index }) => `${file}:${index + 1}`);
    expect(offenders).toEqual([]);
  });

  it('keeps a selected work type a selection, not a level of the Work types trail', () => {
    const page = read('app/organizations/[organizationId]/work/configuration/page.tsx');
    expect(page).not.toMatch(/breadcrumbLabel=/);
    expect(page).toMatch(/title="Work types"/);
  });

  it('gives the Work items Configure rail no type switcher of its own', () => {
    const source = read('features/work/configuration/work-configuration.tsx');
    expect(source).not.toMatch(/from '@\/components\/navigation\/view-nav'/);
    expect(source).toMatch(/variant === 'rail'\) return <TypeDetail/);
  });
});
