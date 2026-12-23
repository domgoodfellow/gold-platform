// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseOption } from '../support/select-field';
import { ShellLayoutProvider } from '@/components/layout/shell-layout-context';
import { PagePanel, WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';
import { calculateOffering, type OfferingRevision } from '@/lib/domain/pricing/offerings';
import { RECEPTIONIST } from '@/tests/support/offering-calculation-fixtures';

/**
 * The Offerings workspace on its own, its server actions replaced: a component added in the shared
 * page drawer, from the catalog or typed, and the headline figures it moves; an optional component
 * counted only while ticked; unknown costs kept apart from confirmed zeros; Save with the figures on
 * screen and a conflict kept on screen; and no Save, Open or History without the rights. Full
 * journeys run in tests/browser/finance-offerings.spec.ts.
 */

const actions = vi.hoisted(() => ({
  listOfferingsAction: vi.fn(),
  openOfferingAction: vi.fn(),
  offeringHistoryAction: vi.fn(),
  saveOfferingAction: vi.fn(),
}));
vi.mock('@/features/finance/planning/offering-actions', () => actions);
const scenarios = vi.hoisted(() => ({ listScenariosAction: vi.fn(), openScenarioAction: vi.fn() }));
vi.mock('@/features/finance/planning/scenario-actions', () => scenarios);
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
const { OfferingWorkspace } = await import('@/features/finance/planning/offerings');

const ORG = '11111111-1111-4111-8111-111111111111';
const OFFERING = '33333333-3333-4333-8333-333333333333';
const CATALOG = [
  { key: 'assistant:USD:month', itemId: '44444444-4444-4444-8444-444444444444', name: 'AI assistant', unit: 'seat', currency: 'USD', kind: 'recurring' as const, amountMinor: 14_900, interval: 'month' as const, expectedCostMinor: 3_000 },
];

function Shell({ children }: { children: ReactNode }) {
  return (
    <ShellLayoutProvider value={{ open: true, viewport: 'desktop', preferenceScope: 'acct' }}>
      <WorkspaceRailProvider>{children}<PagePanel /></WorkspaceRailProvider>
    </ShellLayoutProvider>
  );
}
const revision = (number: number): OfferingRevision => ({
  offeringId: OFFERING, revision: number, name: 'Digital Receptionist', currency: 'USD', currencyDigits: 2, components: RECEPTIONIST,
  catalog: {}, rationale: null, results: calculateOffering(RECEPTIONIST), calculationVersion: 1, createdBy: 'owner', createdAt: '2026-12-23T12:00:00Z',
});
const opened = (number: number) => ({
  offering: { id: OFFERING, name: 'Digital Receptionist', currentRevision: number, createdBy: 'owner', createdAt: '2026-12-23T12:00:00Z', updatedAt: '2026-12-23T12:00:00Z' },
  revision: revision(number),
});
const workspace = (props: Partial<Parameters<typeof OfferingWorkspace>[0]> = {}) => render(
  <Shell><OfferingWorkspace organizationId={ORG} currency="USD" catalog={CATALOG} mayRead mayManage initial={null} {...props} /></Shell>,
);
const metric = (id: string) => screen.getByTestId(id).textContent;
const drawer = () => screen.getByRole('dialog', { name: /Add component|Edit / });

async function addTyped(user: ReturnType<typeof userEvent.setup>, fields: Record<string, string>, usage?: Record<string, string>) {
  await user.click(screen.getByRole('button', { name: 'Add component' }));
  const panel = drawer();
  for (const [label, value] of Object.entries(fields)) fireEvent.change(within(panel).getByLabelText(label), { target: { value } });
  if (usage) {
    await user.click(within(panel).getByRole('checkbox', { name: 'Usage-based price' }));
    for (const [label, value] of Object.entries(usage)) fireEvent.change(within(panel).getByLabelText(label), { target: { value } });
  }
  await user.click(within(panel).getByRole('button', { name: 'Add component' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add component' })).toBeNull());
}

beforeEach(() => {
  for (const fn of [...Object.values(actions), ...Object.values(scenarios)]) fn.mockReset();
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  window.history.replaceState(null, '', '/organizations/org/finance/planning?view=offerings');
});
afterEach(cleanup);

describe('composing an offering', () => {
  it('adds catalog and typed components in the drawer and moves the headline figures', async () => {
    const user = userEvent.setup();
    workspace();
    expect(screen.getByText('Not saved')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Add component' }));
    await chooseOption(within(drawer()).getByLabelText('Start from'), 'assistant:USD:month');
    expect((within(drawer()).getByLabelText('Monthly cost') as HTMLInputElement).value).toBe('30.00');
    await user.click(within(drawer()).getByRole('button', { name: 'Add component' }));
    await waitFor(() => expect(metric('monthly-revenue')).toBe('US$149.00'));

    await addTyped(user, { Name: 'Setup', 'One-time price': '1500', 'One-time cost': '400' });
    await addTyped(user, { Name: 'SMS sender', 'Recurring price': '5', 'Monthly cost': '0' }, { Unit: 'segment', 'Price per unit': '0.04', 'Expected a month': '2000', 'Cost per usage unit': '0.015' });
    expect(metric('one-time-revenue')).toBe('US$1,500.00');
    // 149 + 5 + 2,000 × 0.04.
    expect(metric('monthly-revenue')).toBe('US$234.00');
    expect(metric('monthly-cost')).toBe('US$60.00');

    // Usage assumptions change the simulation in place.
    fireEvent.change(screen.getByLabelText('Expected segment a month for SMS sender'), { target: { value: '1000' } });
    expect(metric('monthly-revenue')).toBe('US$194.00');

    // Removing one channel touches nothing else.
    await user.click(screen.getByRole('button', { name: 'Remove SMS sender' }));
    expect(metric('monthly-revenue')).toBe('US$149.00');
    expect(metric('one-time-revenue')).toBe('US$1,500.00');
  });

  it('keeps a missing cost unknown, apart from a confirmed zero, and counts an optional component only while ticked', async () => {
    const user = userEvent.setup();
    workspace();
    await addTyped(user, { Name: 'Email', 'Recurring price': '19', 'Monthly cost': '0' });
    expect(metric('monthly-cost')).toBe('US$0.00');
    expect(screen.getByText('Confirmed zero', { selector: 'td' })).toBeTruthy();
    await addTyped(user, { Name: 'Website chat', 'Recurring price': '25' });
    expect(metric('monthly-cost')).toBe('Unknown');
    expect(metric('gross-margin')).toBe('Unknown');
    expect(screen.getByText('US$0.00 known · 1 missing')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Edit Website chat' }));
    await chooseOption(within(drawer()).getByLabelText('In the offering'), 'optional');
    await user.click(within(drawer()).getByRole('button', { name: 'Update component' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Edit / })).toBeNull());
    expect(metric('monthly-revenue')).toBe('US$44.00');
    await user.click(screen.getByRole('checkbox', { name: 'Optional' }));
    expect(metric('monthly-revenue')).toBe('US$19.00');
    expect(metric('monthly-cost')).toBe('US$0.00');
    expect(metric('gross-margin')).toBe('100%');
  });

  it('says which field the drawer cannot read and adds nothing', async () => {
    const user = userEvent.setup();
    workspace();
    await user.click(screen.getByRole('button', { name: 'Add component' }));
    fireEvent.change(within(drawer()).getByLabelText('Recurring price'), { target: { value: '19.001' } });
    await user.click(within(drawer()).getByRole('button', { name: 'Add component' }));
    expect(within(drawer()).getByText('Name the component.')).toBeTruthy();
    expect(within(drawer()).getByText('Enter an amount with up to 2 decimal places.')).toBeTruthy();
  });
});

describe('the adjustments', () => {
  it('states one-time revenue, recurring base, estimated usage and projected monthly revenue apart', () => {
    workspace({ initial: opened(1) });
    expect(metric('one-time-revenue')).toBe('US$1,500.00');
    expect(metric('recurring-base')).toBe('US$222.00');
    expect(metric('usage-revenue')).toBe('US$80.00');
    expect(metric('monthly-revenue')).toBe('US$302.00');
    expect(screen.getByText('US$222.00 recurring base · US$80.00 estimated usage')).toBeTruthy();
  });

  it('offers the allowance basis once there is more than one unit, and per unit multiplies the included units', async () => {
    const user = userEvent.setup();
    workspace();
    await user.click(screen.getByRole('button', { name: 'Add component' }));
    const panel = drawer();
    fireEvent.change(within(panel).getByLabelText('Name'), { target: { value: 'AI receptionist' } });
    fireEvent.change(within(panel).getByLabelText('Recurring price'), { target: { value: '99' } });
    fireEvent.change(within(panel).getByLabelText('Monthly cost'), { target: { value: '20' } });
    await user.click(within(panel).getByRole('checkbox', { name: 'Usage-based price' }));
    for (const [label, value] of [['Unit', 'minute'], ['Price per unit', '0.10'], ['Included a month', '500'], ['Expected a month', '1800'], ['Cost per usage unit', '0.03']]) {
      fireEvent.change(within(panel).getByLabelText(label), { target: { value } });
    }
    expect(within(panel).queryByLabelText('Allowance basis')).toBeNull();
    fireEvent.change(within(panel).getByLabelText('Quantity'), { target: { value: '3' } });
    await chooseOption(within(panel).getByLabelText('Allowance basis'), 'per_unit');
    await user.click(within(panel).getByRole('button', { name: 'Add component' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add component' })).toBeNull());
    // 3 × 99 base; (1,800 − 3 × 500) × 0.10 usage.
    expect(metric('recurring-base')).toBe('US$297.00');
    expect(metric('usage-revenue')).toBe('US$30.00');
    expect(screen.getByText('500 × 3')).toBeTruthy();
  });

  it('links a scenario for its cost only, or its cost and suggested price, keeping a later price change', async () => {
    const user = userEvent.setup();
    const SCENARIO_ID = '55555555-5555-4555-8555-555555555555';
    scenarios.listScenariosAction.mockResolvedValue({ ok: true, rows: [{ id: SCENARIO_ID, name: 'Setup estimate', pricedUnit: 'setup', lifecycle: 'active', currentRevision: 2, decisionNote: null, createdBy: 'o', createdAt: '2026-12-23T12:00:00Z', updatedAt: '2026-12-23T12:00:00Z', archivedAt: null }], total: 1, page: 1, pageSize: 20 });
    scenarios.openScenarioAction.mockResolvedValue({ ok: true, revision: { currency: 'USD', revision: 2, selected: 'balanced', results: { costMinor: 40_000, strategies: { balanced: { priceMinor: 150_000 } } } } });
    workspace();
    await user.click(screen.getByRole('button', { name: 'Add component' }));
    const panel = drawer();
    fireEvent.change(within(panel).getByLabelText('Name'), { target: { value: 'Setup' } });
    fireEvent.change(within(panel).getByLabelText('One-time price'), { target: { value: '1200' } });
    await user.click(within(panel).getByRole('button', { name: 'Use a pricing scenario' }));
    await chooseOption(within(panel).getByLabelText('From the scenario'), 'cost_and_price');
    await user.click(await within(panel).findByRole('button', { name: 'Setup estimate' }));
    await waitFor(() => expect((within(panel).getByLabelText('One-time price') as HTMLInputElement).value).toBe('1500.00'));
    expect(within(panel).getByText('Suggested price from Setup estimate · Revision 2')).toBeTruthy();
    expect(within(panel).getByText('US$400.00')).toBeTruthy();
    fireEvent.change(within(panel).getByLabelText('One-time price'), { target: { value: '1400' } });
    expect(within(panel).getByText('Changed from the suggested US$1,500.00')).toBeTruthy();
    // Back to cost only: the price typed stays.
    await chooseOption(within(panel).getByLabelText('From the scenario'), 'cost');
    expect((within(panel).getByLabelText('One-time price') as HTMLInputElement).value).toBe('1400');
    await user.click(within(panel).getByRole('button', { name: 'Add component' }));
    await waitFor(() => expect(metric('one-time-revenue')).toBe('US$1,400.00'));
    expect(scenarios.openScenarioAction).toHaveBeenCalledWith({ organizationId: ORG, scenarioId: SCENARIO_ID });
  });
});

describe('saving', () => {
  it('saves with the figures on screen and shows the saved revision', async () => {
    const user = userEvent.setup();
    actions.saveOfferingAction.mockResolvedValue({ ok: true, ...opened(1) });
    workspace();
    await addTyped(user, { Name: 'Email', 'Recurring price': '19', 'Monthly cost': '2' });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = screen.getByRole('dialog', { name: 'Save offering' });
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Digital Receptionist' } });
    await user.click(within(dialog).getByRole('button', { name: 'Save offering' }));
    await waitFor(() => expect(actions.saveOfferingAction).toHaveBeenCalledOnce());
    expect(actions.saveOfferingAction.mock.calls[0][0]).toMatchObject({
      organizationId: ORG, offeringId: null, expectedRevision: null, name: 'Digital Receptionist',
      reviewed: { one_time_revenue_minor: 0, one_time_cost_minor: 0, monthly_revenue_minor: 1_900, monthly_cost_minor: 200 },
    });
    await waitFor(() => expect(screen.getByText('Saved')).toBeTruthy());
    expect(screen.getByTestId('offering-name').textContent).toBe('Digital Receptionist');
    expect(metric('monthly-revenue')).toBe('US$302.00');
    expect(new URL(window.location.href).searchParams.get('offering')).toBe(OFFERING);
  });

  it('keeps what is typed when another revision was saved first', async () => {
    const user = userEvent.setup();
    actions.saveOfferingAction.mockResolvedValue({ ok: false, error: 'This offering was saved elsewhere as revision 2.', currentRevision: 2 });
    workspace({ initial: opened(1) });
    expect(screen.getByText('Saved')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove SMS sender' }));
    expect(screen.getByText('Not saved')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Save revision 2' })).getByRole('button', { name: 'Save revision' }));
    expect(await screen.findByText('This offering was saved elsewhere as revision 2.')).toBeTruthy();
    expect(metric('monthly-revenue')).toBe('US$217.00');
  });
});

describe('rights', () => {
  it('offers neither Save, Open nor History without the rights, and asks the server for nothing', async () => {
    const user = userEvent.setup();
    workspace({ mayRead: false, mayManage: false });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Offering actions' }));
    expect(screen.queryByRole('menuitem', { name: 'Open…' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'New offering' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Add component' }));
    expect(within(drawer()).queryByRole('button', { name: 'Use a pricing scenario' })).toBeNull();
    for (const fn of Object.values(actions)) expect(fn).not.toHaveBeenCalled();
  });

  it('lets cost.read open and see history without saving', async () => {
    const user = userEvent.setup();
    workspace({ mayManage: false, initial: opened(1) });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Offering actions' }));
    expect(screen.getByRole('menuitem', { name: 'Open…' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'History…' })).toBeTruthy();
  });
});
