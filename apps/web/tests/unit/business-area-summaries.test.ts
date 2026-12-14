import { describe, expect, it } from 'vitest';
import { AREAS } from '@/lib/navigation/workspaces';
import { projectShell, reachableItems, type ShellInput } from '@/lib/navigation/shell';
import { AREA_FIGURE_LIMIT, AREA_SHORTCUT_LIMIT, businessAreaSummaries } from '@/lib/application/home/business-area-summaries';
import { MODULES } from '@/lib/navigation/workspaces';
import { emptySource, type HomeResult, type HomeSource, type HomeSourceData } from '@/lib/application/home/contracts';
import { ALL_CAPABILITIES, type Capability } from '@/lib/domain/tenancy/capabilities';

/** Preview branch: the Dashboard's area cards present Home's own reads and the sidebar's own links. */
const ORG = '11111111-1111-4111-8111-111111111111';
const base = `/organizations/${ORG}`;
const gate = (capabilities: readonly Capability[] = ALL_CAPABILITIES): ShellInput => ({
  organizationId: ORG, enabledModules: new Set(['billing', 'assets', 'automations', 'reporting', 'reception']), featureAvailability: new Set(AREAS.flatMap((area) => area.featureKeys ?? [])), capabilities: new Set(capabilities), schedulableWork: true,
});
const ready = (source: HomeSource, data: Partial<HomeSourceData> = {}): HomeResult => ({ source, state: 'ready', data: { ...emptySource(source), ...data } });

const crm = ready('CRM', {
  metrics: [{ key: 'opportunities', label: 'Open opportunities', value: 0, definition: 'Open', href: `${base}/crm/opportunities?kind=open` }],
  performance: [{ key: 'customers', label: 'Contacts', value: 93, definition: 'All contacts', href: `${base}/crm/contacts` }],
  categories: [{ key: 'follow-up', label: 'Tasks due by today', total: 4, href: `${base}/crm/tasks?status=open` }],
});
const finance = ready('Finance', {
  metrics: [{ key: 'overdue-invoices', label: 'Overdue invoices', value: 2, definition: 'Overdue', href: `${base}/finance/invoices?status=overdue` }],
  categories: [{ key: 'invoice', label: 'Overdue invoices', total: 2, href: `${base}/finance/invoices?status=overdue` }],
  performance: [
    { key: 'Payments recorded:CAD', label: 'Payments recorded · CAD', value: '$10.00', definition: 'This period', href: `${base}/finance/payments` },
    { key: 'Outstanding invoices:CAD', label: 'Outstanding invoices · CAD', value: '$3,200.00', definition: 'Now', href: `${base}/finance/invoices?status=outstanding` },
  ],
});

describe('business-area summaries', () => {
  const sections = projectShell(gate());
  const areas = businessAreaSummaries({ results: [crm, finance, { source: 'Support', state: 'unavailable' }] }, sections);

  it('gives one card per workspace the sidebar offers, in the same order and words', () => {
    const workspaces = sections.find((section) => section.key === 'workspaces')!.items;
    expect(areas.map((area) => [area.key, area.label])).toEqual(workspaces.map((row) => [row.key, row.label]));
  });

  it('shows a zero as 0 and keeps figures that do not follow the reporting period', () => {
    const card = areas.find((area) => area.key === 'workspace-crm')!;
    expect(card.state).toBe('ready');
    expect(card.figures.map((figure) => [figure.label, figure.value])).toEqual([['Open opportunities', 0], ['Contacts', 93]]);
    expect(card.exceptions.map((exception) => [exception.label, exception.total])).toEqual([['Tasks due by today', 4]]);
    expect(card.overviewHref).toBe(`${base}/crm`);
  });

  it('never repeats a figure as an exception, and leaves period figures to Business performance', () => {
    const card = areas.find((area) => area.key === 'workspace-finance')!;
    expect(card.figures.map((figure) => figure.label)).toEqual(['Overdue invoices', 'Outstanding invoices · CAD']);
    expect(card.exceptions).toEqual([]);
  });

  it('says a failed source failed, with no figure, and a source Home does not read for this person offers links alone', () => {
    expect(areas.find((area) => area.key === 'workspace-support')).toMatchObject({ state: 'unavailable', figures: [], exceptions: [] });
    expect(areas.find((area) => area.key === 'workspace-marketing')).toMatchObject({ state: 'none', figures: [] });
  });

  it('links only to pages the sidebar already offers, a few per card, never the workspace Dashboard twice', () => {
    const offered = new Set(reachableItems(sections).map((item) => item.href));
    for (const area of areas) {
      expect(area.shortcuts.length, area.key).toBeLessThanOrEqual(AREA_SHORTCUT_LIMIT);
      expect(area.figures.length, area.key).toBeLessThanOrEqual(AREA_FIGURE_LIMIT);
      for (const page of area.shortcuts) {
        expect(offered.has(page.href), page.href).toBe(true);
        expect(page.href, area.key).not.toBe(area.overviewHref);
      }
    }
  });

  it('draws no card for a workspace this person cannot open, and no link to a page they cannot open', () => {
    const limited = businessAreaSummaries({ results: [crm] }, projectShell(gate(['customer.read'])));
    expect(limited.map((area) => area.key)).not.toContain('workspace-marketing');
    // Studio's overview is open to any member; its editors need organization.manage.
    expect(limited.find((area) => area.key === 'workspace-studio')).toMatchObject({ state: 'none', shortcuts: [] });
  });

  it('offers pages only on a card with no figure and no next step', () => {
    expect(areas.find((area) => area.key === 'workspace-crm')!.shortcuts).toEqual([]);
    expect(areas.find((area) => area.key === 'workspace-support')!.shortcuts.length).toBeGreaterThan(0);
  });

  it('enters each card at its detail view, or at the configuration a configuration-only member may open', () => {
    expect(areas.find((area) => area.key === 'workspace-crm')).toMatchObject({ href: `${base}/crm`, overviewHref: `${base}/crm` });
    const configOnly = businessAreaSummaries({ results: [] }, projectShell({ ...gate(), enabledModules: new Set(), featureAvailability: new Set() }));
    const comms = configOnly.find((area) => area.key === 'workspace-communications')!;
    expect(comms.overviewHref).toBeNull();
    expect(comms.href).toContain('/comms/configuration');
    expect(configOnly.every((area) => area.href.startsWith(`${base}/`))).toBe(true);
  });
});

describe('business-area conditions and next steps', () => {
  const sections = projectShell({ ...gate(), enabledModules: new Set(MODULES.map((module) => module.key)) });
  const card = (key: string, results: HomeResult[]) => businessAreaSummaries({ results }, sections).find((area) => area.key === key)!;

  it('keeps an independent warning beside an exception, each warning once by its key', () => {
    const studio = card('workspace-studio', [ready('Studio', {
      categories: [{ key: 'website-revision', label: 'Website revision awaiting review', total: 1, href: `${base}/studio/website` }],
      health: [
        { key: 'website', source: 'Studio', state: 'No published website', detail: 'Nothing published yet.', href: `${base}/studio/website`, warning: true },
        { key: 'website', source: 'Studio', state: 'No published website', detail: 'Nothing published yet.', href: `${base}/studio/website`, warning: true },
      ],
    })]);
    expect(studio.exceptions.map((exception) => exception.key)).toEqual(['website-revision']);
    expect(studio.statuses.map((status) => status.key)).toEqual(['website']);
    expect(studio.condition).toBe('attention');
    expect(studio.action).toEqual({ key: 'website', label: 'Publish website', href: `${base}/studio/website` });
  });

  it('chooses Create agent with no agent, Switch on an agent with agents but none answering, and nothing once one answers', () => {
    const ai = (health: HomeSourceData['health']) => card('workspace-ai', [ready('AI', { health })]);
    expect(ai([{ key: 'agents-empty', source: 'AI', state: 'No agents yet', detail: '', href: `${base}/ai/agents?create=1`, warning: false }])).toMatchObject({ condition: 'setup', action: { label: 'Create agent', href: `${base}/ai/agents?create=1` } });
    expect(ai([{ key: 'deployments-empty', source: 'AI', state: 'No agent is answering', detail: '', href: `${base}/ai/deployments`, warning: false }])).toMatchObject({ condition: 'setup', action: { label: 'Switch on an agent', href: `${base}/ai/deployments` } });
    expect(ai([{ key: 'deployment:d1', source: 'AI', state: 'Answering', detail: 'Website chat', href: `${base}/ai/agents/a1?section=channels`, warning: false }])).toMatchObject({ condition: 'healthy', action: null });
  });

  it('offers call wrap-up only when calls await it, and setup only through the read’s own destination', () => {
    const comms = card('workspace-communications', [ready('Communications', { categories: [{ key: 'call-wrap-up', label: 'Calls awaiting wrap-up', total: 2, href: `${base}/calls?wrap=1` }] })]);
    expect(comms.action).toEqual({ key: 'call-wrap-up', label: 'Complete call wrap-up', href: `${base}/calls?wrap=1` });
    expect(card('workspace-communications', [ready('Communications', { categories: [{ key: 'call-wrap-up', label: 'Calls awaiting wrap-up', total: 0, href: `${base}/calls?wrap=1` }] })]).action).toBeNull();
    const money = card('workspace-finance', [ready('Finance', { health: [{ key: 'feature:price_book', source: 'Finance', state: 'Needs setup', detail: 'Nothing is priced yet', href: `${base}/finance/catalog`, warning: true }] })]);
    expect(money).toMatchObject({ condition: 'setup', action: { label: 'Finish setup', href: `${base}/finance/catalog` } });
  });

  it('tells empty from healthy: a loaded area with nothing in it yet is empty', () => {
    expect(card('workspace-crm', [ready('CRM', { metrics: [{ key: 'opportunities', label: 'Open opportunities', value: 0, definition: '', href: `${base}/crm/opportunities` }] })]).condition).toBe('empty');
    expect(card('workspace-crm', [ready('CRM', { metrics: [{ key: 'opportunities', label: 'Open opportunities', value: 5, definition: '', href: `${base}/crm/opportunities` }] })]).condition).toBe('healthy');
    expect(card('workspace-crm', [{ source: 'CRM', state: 'unavailable' }]).condition).toBe('unavailable');
  });
});
