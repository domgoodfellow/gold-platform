import { describe, expect, it } from 'vitest';
import { AREAS } from '@/lib/navigation/workspaces';
import { projectShell, reachableItems, type ShellInput } from '@/lib/navigation/shell';
import { AREA_FIGURE_LIMIT, AREA_SHORTCUT_LIMIT, businessAreaSummaries } from '@/lib/application/home/business-area-summaries';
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
});
