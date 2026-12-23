// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../support/select-field';
import { compareStrategies, emptyPricingDraft, STRATEGIES, type PricingDraft } from '@/lib/domain/pricing/planning';
import { draftInputs, type PricingScenarioRevision, type PricingScenarioSummary } from '@/lib/domain/pricing/scenarios';

/**
 * The saved pricing scenario workspace on its own, its server actions replaced: the saved and unsaved
 * states, Save and Save revision, New scenario and Revert changes (each asking before anything is
 * discarded), opening revisions from History a page at a time, Compare choosing exact revisions,
 * Archive and Restore, read-only access, a save conflict, a failed save that keeps what was typed,
 * and the keyboard path with focus returned to the menu. Full journeys run in
 * tests/browser/finance-scenarios.spec.ts.
 */

const actions = vi.hoisted(() => ({
  listScenariosAction: vi.fn(),
  openScenarioAction: vi.fn(),
  scenarioHistoryAction: vi.fn(),
  compareScenariosAction: vi.fn(),
  saveScenarioAction: vi.fn(),
  previewCatalogRefreshAction: vi.fn(),
  restoreRevisionAction: vi.fn(),
  duplicateScenarioAction: vi.fn(),
  renameScenarioAction: vi.fn(),
  archiveScenarioAction: vi.fn(),
}));
vi.mock('@/features/finance/planning/scenario-actions', () => actions);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
const { PricingScenarioWorkspace } = await import('@/features/finance/planning/pricing-scenarios');

const ORG = '11111111-1111-4111-8111-111111111111';
const SCENARIO = '22222222-2222-4222-8222-222222222222';

function receptionist(hours: string): PricingDraft {
  const base = emptyPricingDraft('CAD');
  return {
    scenario: { ...base.scenario, laborQuantity: hours, laborRate: { amount: '100', currency: 'CAD' }, materials: { amount: '0', currency: 'CAD' }, supplier: { amount: '0', currency: 'CAD' }, other: { amount: '250', currency: 'CAD' }, zeroCostNote: 'Remote setup.' },
    margins: { conservative: '30', balanced: '50', premium: '65' },
    selected: 'balanced',
    catalogId: '',
  };
}
function revision(hours: string, number: number): PricingScenarioRevision {
  const draft = receptionist(hours);
  const parsed = draftInputs(draft);
  if (!parsed.ok) throw new Error(parsed.reason);
  const results = compareStrategies(draft.scenario, STRATEGIES.map((strategy) => draft.margins[strategy.key]));
  return {
    ...parsed.inputs, scenarioId: SCENARIO, revision: number, scenarioName: 'Receptionist setup', decisionNote: null, pricedUnit: 'setup', currencyDigits: 2,
    catalog: null, fx: null, rationale: null, calculationVersion: 1, restoredFrom: null, createdBy: 'owner', createdAt: '2026-12-22T12:00:00Z',
    results: {
      laborMinor: results[0].result.costPartsMinor!.labor, costMinor: results[0].result.estimatedCostMinor!,
      strategies: Object.fromEntries(STRATEGIES.map((strategy, index) => [strategy.key, { marginBp: parsed.inputs.marginsBp[strategy.key], priceMinor: results[index].result.suggestedPriceMinor!, profitMinor: results[index].result.estimatedProfitMinor!, marginPercent: results[index].result.estimatedMarginPercent, catalogDifferenceMinor: null }])) as PricingScenarioRevision['results']['strategies'],
    },
  };
}
function summary(current: number, extra: Partial<PricingScenarioSummary> = {}): PricingScenarioSummary {
  return { id: SCENARIO, name: 'Receptionist setup', pricedUnit: 'setup', lifecycle: 'active', currentRevision: current, decisionNote: null, createdBy: 'owner', createdAt: '2026-12-22T12:00:00Z', updatedAt: '2026-12-22T12:00:00Z', archivedAt: null, ...extra };
}
const opened = (hours: string, number: number, current = number) => ({ scenario: summary(current), revision: revision(hours, number) });

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const toolbar = () => screen.getByTestId('scenario-name').parentElement!;
async function menu(user: ReturnType<typeof userEvent.setup>, item: string) {
  await user.click(screen.getByRole('button', { name: 'Scenario actions' }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}
const history = (rows: PricingScenarioRevision[], total: number, page = 1) => ({ ok: true, rows: rows.map((row) => ({ ...row, author: 'Owner' })), total, page, pageSize: 25 });

beforeEach(() => {
  for (const fn of Object.values(actions)) fn.mockReset();
  window.history.replaceState(null, '', '/organizations/org/finance/planning');
});
afterEach(cleanup);

describe('the scratch calculator without cost.read', () => {
  it('calculates from what is typed and asks the server for nothing saved', () => {
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead={false} mayManage={false} initial={null} />);
    expect(screen.queryByRole('button', { name: 'Scenario actions' })).toBeNull();
    expect(screen.queryByTestId('scenario-name')).toBeNull();
    for (const [label, value] of [['Labor hours', '10'], ['Cost per hour', '100'], ['Materials', '0'], ['Suppliers', '0'], ['Other direct costs', '250'], ['Why is a cost zero?', 'Remote setup.'], ['Balanced target margin (%)', '50']]) type(label, value);
    expect(screen.getByTestId('suggested-price')).toHaveTextContent('CA$2,500.00');
    expect(Object.values(actions).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });
});

describe('saving', () => {
  it('saves a new scenario with the figures on screen, then reads Saved at revision 1', async () => {
    const user = userEvent.setup();
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={null} />);
    expect(screen.getByTestId('scenario-name')).toHaveTextContent('New scenario');
    expect(within(toolbar()).queryByText('Not saved')).toBeNull();
    for (const [label, value] of [['Labor hours', '10'], ['Cost per hour', '100'], ['Materials', '0'], ['Suppliers', '0'], ['Other direct costs', '250'], ['Why is a cost zero?', 'Remote setup.'],
      ['Conservative target margin (%)', '30'], ['Balanced target margin (%)', '50'], ['Premium target margin (%)', '65']]) type(label, value);
    expect(within(toolbar()).getByText('Not saved')).toBeInTheDocument();
    actions.saveScenarioAction.mockResolvedValue({ ok: true, ...opened('10', 1) });
    await user.click(within(toolbar()).getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save scenario' });
    expect(within(dialog).getByRole('button', { name: 'Save scenario' })).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Name'), 'Receptionist setup');
    await user.type(within(dialog).getByLabelText('Priced unit'), 'setup');
    await user.click(within(dialog).getByRole('button', { name: 'Save scenario' }));
    await waitFor(() => expect(screen.getByTestId('scenario-revision')).toHaveTextContent('Revision 1'));
    expect(actions.saveScenarioAction).toHaveBeenCalledWith(expect.objectContaining({
      organizationId: ORG, scenarioId: null, expectedRevision: null, name: 'Receptionist setup', pricedUnit: 'setup', catalogFromRevision: null,
      reviewed: { cost_minor: 125_000, strategies: { conservative: { price_minor: 178_572, catalog_difference_minor: null }, balanced: { price_minor: 250_000, catalog_difference_minor: null }, premium: { price_minor: 357_143, catalog_difference_minor: null } } },
    }));
    expect(within(toolbar()).getByText('Saved')).toBeInTheDocument();
    expect(within(toolbar()).getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(window.location.search).toBe(`?scenario=${SCENARIO}`);
  });

  it('saves the next revision against the revision it expects', async () => {
    const user = userEvent.setup();
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={opened('10', 1)} />);
    expect(within(toolbar()).getByText('Saved')).toBeInTheDocument();
    type('Labor hours', '12');
    expect(within(toolbar()).getByText('Not saved')).toBeInTheDocument();
    actions.saveScenarioAction.mockResolvedValue({ ok: true, ...opened('12', 2) });
    await user.click(within(toolbar()).getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save revision 2' });
    await user.click(within(dialog).getByRole('button', { name: 'Save revision' }));
    await waitFor(() => expect(screen.getByTestId('scenario-revision')).toHaveTextContent('Revision 2'));
    expect(actions.saveScenarioAction).toHaveBeenCalledWith(expect.objectContaining({ scenarioId: SCENARIO, expectedRevision: 1, name: null, pricedUnit: 'setup' }));
  });

  it('keeps everything typed when a save fails, and says why', async () => {
    const user = userEvent.setup();
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={opened('10', 1)} />);
    type('Labor hours', '12');
    actions.saveScenarioAction.mockResolvedValue({ ok: false, error: 'Something went wrong. Try again.', code: 'pricing_scenarios.failed' });
    await user.click(within(toolbar()).getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save revision 2' });
    await user.type(within(dialog).getByLabelText('What changed'), 'Longer onboarding call');
    await user.click(within(dialog).getByRole('button', { name: 'Save revision' }));
    expect(await within(dialog).findByText('Something went wrong. Try again.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('What changed')).toHaveValue('Longer onboarding call');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Labor hours')).toHaveValue('12');
    expect(within(toolbar()).getByText('Not saved')).toBeInTheDocument();
    expect(screen.getByTestId('scenario-revision')).toHaveTextContent('Revision 1');
  });

  it('on a conflict offers the current revision, and asks before discarding what is typed', async () => {
    const user = userEvent.setup();
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={opened('10', 1)} />);
    type('Labor hours', '12');
    actions.saveScenarioAction.mockResolvedValue({ ok: false, error: 'This scenario was saved elsewhere as revision 3.', code: 'pricing_scenarios.conflict', currentRevision: 3 });
    await user.click(within(toolbar()).getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'Save revision 2' });
    await user.click(within(dialog).getByRole('button', { name: 'Save revision' }));
    expect(await within(dialog).findByText('This scenario was saved elsewhere as revision 3.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save revision' })).toBeDisabled();
    actions.openScenarioAction.mockResolvedValue({ ok: true, ...opened('11', 3) });
    await user.click(within(dialog).getByRole('button', { name: 'Open revision 3' }));
    const confirm = await screen.findByRole('dialog', { name: 'Open revision 3?' });
    expect(actions.openScenarioAction).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole('button', { name: 'Discard and open revision 3' }));
    await waitFor(() => expect(screen.getByTestId('scenario-revision')).toHaveTextContent('Revision 3'));
    expect(actions.openScenarioAction).toHaveBeenCalledWith({ organizationId: ORG, scenarioId: SCENARIO, revision: 3 });
    expect(screen.getByLabelText('Labor hours')).toHaveValue('11');
  });
});

describe('starting over and reverting', () => {
  it('offers Revert changes only while there are unsaved changes, asks first, and saves nothing', async () => {
    const user = userEvent.setup();
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={opened('10', 1)} />);
    await user.click(screen.getByRole('button', { name: 'Scenario actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Revert changes' })).toBeNull();
    await user.keyboard('{Escape}');
    type('Labor hours', '12');
    await menu(user, 'Revert changes');
    const confirm = await screen.findByRole('dialog', { name: 'Revert to revision 1?' });
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Labor hours')).toHaveValue('12');
    await menu(user, 'Revert changes');
    await user.click(within(await screen.findByRole('dialog', { name: 'Revert to revision 1?' })).getByRole('button', { name: 'Revert changes' }));
    await waitFor(() => expect(screen.getByLabelText('Labor hours')).toHaveValue('10'));
    expect(within(toolbar()).getByText('Saved')).toBeInTheDocument();
    expect(screen.getByTestId('scenario-revision')).toHaveTextContent('Revision 1');
    expect(Object.values(actions).every((fn) => fn.mock.calls.length === 0)).toBe(true);
  });

  it('starts a new scenario at once when nothing is unsaved, and asks first when something is', async () => {
    const user = userEvent.setup();
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={opened('10', 1)} />);
    type('Labor hours', '12');
    await menu(user, 'New scenario');
    const confirm = await screen.findByRole('dialog', { name: 'Start a new scenario?' });
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByTestId('scenario-name')).toHaveTextContent('Receptionist setup');
    await menu(user, 'New scenario');
    await user.click(within(await screen.findByRole('dialog', { name: 'Start a new scenario?' })).getByRole('button', { name: 'Discard and start new' }));
    await waitFor(() => expect(screen.getByTestId('scenario-name')).toHaveTextContent('New scenario'));
    expect(screen.getByLabelText('Labor hours')).toHaveValue('');
    expect(window.location.search).toBe('');
  });
});

describe('history', () => {
  it('pages revisions and opens an older one, asking first while changes are unsaved', async () => {
    const user = userEvent.setup();
    const rows = Array.from({ length: 25 }, (_, index) => revision('10', 30 - index));
    actions.scenarioHistoryAction.mockImplementation(async ({ page }: { page: number }) => (page === 1 ? history(rows, 30) : history([revision('9', 5), revision('8', 4)], 30, 2)));
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={opened('10', 30)} />);
    type('Labor hours', '12');
    await menu(user, 'History…');
    const dialog = await screen.findByRole('dialog', { name: 'History of Receptionist setup' });
    expect(await within(dialog).findByText('1–25')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(await within(dialog).findByRole('button', { name: 'Open revision 4' })).toBeInTheDocument();
    expect(actions.scenarioHistoryAction).toHaveBeenLastCalledWith({ organizationId: ORG, scenarioId: SCENARIO, page: 2 });
    actions.openScenarioAction.mockResolvedValue({ ok: true, ...opened('8', 4, 30) });
    await user.click(within(dialog).getByRole('button', { name: 'Open revision 4' }));
    const confirm = await screen.findByRole('dialog', { name: 'Open revision 4?' });
    expect(actions.openScenarioAction).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole('button', { name: 'Discard and open revision 4' }));
    await waitFor(() => expect(screen.getByTestId('scenario-revision')).toHaveTextContent('Revision 4'));
    expect(screen.getByText('Revision 30 is current')).toBeInTheDocument();
    expect(window.location.search).toBe(`?scenario=${SCENARIO}&revision=4`);
  });
});

describe('comparing', () => {
  it('starts from the open revision and the one before, adds an exact revision of another scenario, and keeps the draft', async () => {
    const user = userEvent.setup();
    const other: PricingScenarioSummary = { ...summary(7), id: '33333333-3333-4333-8333-333333333333', name: 'Weekend receptionist setup with after-hours cover' };
    actions.listScenariosAction.mockResolvedValue({ ok: true, rows: [other], total: 41, page: 1, pageSize: 20 });
    actions.scenarioHistoryAction.mockResolvedValue(history([{ ...revision('14', 7), scenarioId: other.id }, { ...revision('13', 6), scenarioId: other.id }], 7));
    actions.compareScenariosAction.mockResolvedValue({ ok: true, labels: ['A', 'B', 'C'], comparison: { comparable: true, currency: 'CAD', unit: 'setup', inputs: [], figures: [{ key: 'price', label: 'Suggested price', values: ['CA$2,500.00', 'CA$2,900.00', 'CA$3,100.00'], changes: [null, '+CA$400.00', '+CA$600.00'] }] } });
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={opened('12', 2)} />);
    type('Labor hours', '15');
    await menu(user, 'Compare…');
    const dialog = await screen.findByRole('dialog', { name: 'Compare' });
    const chosen = within(dialog).getByRole('list', { name: 'Revisions to compare' });
    expect(within(chosen).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Receptionist setup · Revision 1Remove', 'Receptionist setup · Revision 2Remove']);
    await user.type(within(dialog).getByLabelText('Search'), 'weekend');
    await waitFor(() => expect(actions.listScenariosAction).toHaveBeenLastCalledWith({ organizationId: ORG, q: 'weekend', archived: false, page: 1 }));
    await user.click(await within(dialog).findByRole('button', { name: other.name }));
    await user.click(await within(dialog).findByRole('button', { name: 'Add revision 6' }));
    expect(within(chosen).getAllByRole('listitem')).toHaveLength(3);
    expect(within(dialog).queryByLabelText('Search')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Compare' }));
    expect(actions.compareScenariosAction).toHaveBeenCalledWith({ organizationId: ORG, picks: [{ scenarioId: SCENARIO, revision: 1 }, { scenarioId: SCENARIO, revision: 2 }, { scenarioId: other.id, revision: 6 }] });
    expect(await within(dialog).findByText('+CA$600.00')).toBeInTheDocument();
    // Removing one brings the picker back where it was.
    await user.click(within(dialog).getByRole('button', { name: `Remove ${other.name} revision 6` }));
    expect(within(dialog).getByRole('button', { name: 'All scenarios' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'All scenarios' }));
    expect(within(dialog).getByLabelText('Search')).toHaveValue('weekend');
    await user.keyboard('{Escape}');
    expect(screen.getByLabelText('Labor hours')).toHaveValue('15');
    expect(screen.getByTestId('scenario-revision')).toHaveTextContent('Revision 2');
  });
});

describe('archive and restore', () => {
  it('archives after confirming, hides Save, and restores from the menu', async () => {
    const user = userEvent.setup();
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={opened('10', 1)} />);
    actions.archiveScenarioAction.mockResolvedValueOnce({ ok: true, scenario: summary(1, { lifecycle: 'archived', archivedAt: '2026-12-23T00:00:00Z' }) });
    await menu(user, 'Archive…');
    await user.click(within(await screen.findByRole('dialog', { name: 'Archive Receptionist setup?' })).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(within(toolbar()).getByText('Archived')).toBeInTheDocument());
    expect(within(toolbar()).queryByRole('button', { name: 'Save' })).toBeNull();
    actions.archiveScenarioAction.mockResolvedValueOnce({ ok: true, scenario: summary(1) });
    await menu(user, 'Restore scenario');
    await waitFor(() => expect(within(toolbar()).queryByText('Archived')).toBeNull());
    expect(actions.archiveScenarioAction).toHaveBeenLastCalledWith({ organizationId: ORG, scenarioId: SCENARIO, archived: false });
    expect(within(toolbar()).getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });
});

describe('read-only access', () => {
  it('reads, opens history and compares, with no way to change anything', async () => {
    const user = userEvent.setup();
    actions.scenarioHistoryAction.mockResolvedValue(history([revision('12', 2), revision('10', 1)], 2));
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage={false} initial={opened('12', 2)} />);
    expect(within(toolbar()).queryByRole('button', { name: 'Save' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Scenario actions' }));
    const items = screen.getAllByRole('menuitem').map((item) => item.textContent);
    expect(items).toEqual(['New scenario', 'Open…', 'History…', 'Compare…']);
    await user.click(screen.getByRole('menuitem', { name: 'History…' }));
    const dialog = await screen.findByRole('dialog', { name: 'History of Receptionist setup' });
    expect(await within(dialog).findByRole('button', { name: 'Open revision 1' })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /^Restore/ })).toBeNull();
  });
});

describe('keyboard', () => {
  it('opens a dialog from the menu by keyboard, and Escape returns focus to the menu', async () => {
    const user = userEvent.setup();
    actions.scenarioHistoryAction.mockResolvedValue(history([revision('10', 1)], 1));
    render(<PricingScenarioWorkspace organizationId={ORG} currency="CAD" items={[]} mayRead mayManage initial={opened('10', 1)} />);
    const trigger = screen.getByRole('button', { name: 'Scenario actions' });
    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menuitem', { name: 'History…' });
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'History…' })).toHaveFocus();
    await user.keyboard('{Enter}');
    const dialog = await screen.findByRole('dialog', { name: 'History of Receptionist setup' });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger).toHaveFocus();
  });
});
