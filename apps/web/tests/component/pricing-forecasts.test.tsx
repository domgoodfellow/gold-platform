// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateForecast, type ForecastRevision } from '@/lib/domain/pricing/forecasts';
import { calculateOffering } from '@/lib/domain/pricing/offerings';
import { DIALER } from '@/tests/support/forecast-calculation-fixtures';
import { RECEPTIONIST } from '@/tests/support/offering-calculation-fixtures';

/** The Forecast workspace with its server actions replaced. */

const actions = vi.hoisted(() => ({ listForecastsAction: vi.fn(), openForecastAction: vi.fn(), forecastHistoryAction: vi.fn(), saveForecastAction: vi.fn() }));
vi.mock('@/features/finance/planning/forecast-actions', () => actions);
const offerings = vi.hoisted(() => ({ listOfferingsAction: vi.fn(), openOfferingAction: vi.fn(), offeringHistoryAction: vi.fn(), saveOfferingAction: vi.fn() }));
vi.mock('@/features/finance/planning/offering-actions', () => offerings);
vi.mock('@/features/finance/planning/scenario-actions', () => ({ listScenariosAction: vi.fn(), openScenarioAction: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
const { ForecastWorkspace } = await import('@/features/finance/planning/forecasts');

const ORG = '11111111-1111-4111-8111-111111111111', FORECAST = '33333333-3333-4333-8333-333333333333', OFFERING = '44444444-4444-4444-8444-444444444444';
const revision = (number: number): ForecastRevision => ({
  forecastId: FORECAST, revision: number, name: 'First niche', currency: 'CAD', currencyDigits: 2, assumptions: DIALER, results: calculateForecast(DIALER), rationale: null, createdBy: 'owner', createdAt: '2026-12-27T12:00:00Z',
});
const opened = (number = 1) => ({ forecast: { id: FORECAST, name: 'First niche', currentRevision: number, updatedAt: '2026-12-27T12:00:00Z' }, revision: revision(number) });
const workspace = (props: Partial<Parameters<typeof ForecastWorkspace>[0]> = {}) => render(
  <ForecastWorkspace organizationId={ORG} currency="CAD" links={{ sales: { href: '/leads', label: 'Leads' } }} mayUseOfferings mayManage initial={null} {...props} />,
);
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const figure = (id: string) => screen.getByTestId(id).textContent;
const panel = (name: string) => screen.getByRole('region', { name });

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.history.replaceState(null, '', '/organizations/org/finance/planning?view=forecast');
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Forecast', () => {
  it('says what is still needed, then fills every panel, and moves them together when one assumption changes', () => {
    workspace();
    expect(figure('forecast-customers')).toBe('—');
    expect(within(panel('Sales')).getByText('Enter leads a month, leads won, customers who leave and a price.')).toBeInTheDocument();
    for (const [label, value] of [['Leads a month', '20'], ['Leads won', '10'], ['Leaving a month', '0'], ['Monthly price', '299'], ['Monthly cost', '70'], ['Marketing', '400'], ['Fixed costs', '600'],
      ['Per new customer', '10'], ['Per customer a month', '1'], ['Available a month', '40']]) type(label, value);
    expect(figure('forecast-customers')).toBe('24');
    expect(figure('forecast-recurring')).toContain('7,176.00');
    expect(panel('Work')).toHaveTextContent('40 · not enough from month 11');
    expect(within(panel('Costs')).getByText(/200\.00/)).toBeInTheDocument();
    const profit = figure('forecast-year-profit');
    type('Leads won', '5');
    expect(figure('forecast-customers')).toBe('12');
    expect(panel('Work')).toHaveTextContent('enough for all 12 months');
    expect(figure('forecast-year-profit')).not.toBe(profit);
    expect(within(panel('Sales')).getByRole('link', { name: /Leads/ })).toHaveAttribute('href', '/leads');
  });

  it('keeps profit unknown while a cost is blank', () => {
    workspace({ initial: opened() });
    type('Fixed costs', '');
    expect(figure('forecast-profit')).toBe('Unknown');
    expect(figure('forecast-year-profit')).toBe('Unknown');
    expect(screen.getAllByText('1 cost is missing').length).toBeGreaterThan(0);
  });

  it('compares competitor prices with yours', async () => {
    const user = userEvent.setup();
    workspace({ initial: opened() });
    for (const [index, price] of ['249', '399'].entries()) {
      await user.click(screen.getByRole('button', { name: 'Add price' }));
      type(`Name of competitor ${index + 1}`, `Rival ${index + 1}`);
      type(`Monthly price of Rival ${index + 1}`, price);
    }
    expect(figure('market-range')).toMatch(/249\.00 to .*399\.00 a month · yours is .*299\.00, below 1 of 2/);
    type('Source of Rival 1', 'https://rival.example/pricing');
    expect(screen.getByRole('link', { name: 'Open the source of Rival 1' })).toHaveAttribute('href', 'https://rival.example/pricing');
    type('Source of Rival 1', 'javascript:alert(1)');
    expect(screen.queryByRole('link', { name: 'Open the source of Rival 1' })).toBeNull();
  });

  it('starts from a saved offering, says when its price was changed, and refuses another currency', async () => {
    const user = userEvent.setup();
    offerings.listOfferingsAction.mockResolvedValue({ ok: true, rows: [{ id: OFFERING, name: 'Digital Receptionist', currentRevision: 2, createdBy: 'o', createdAt: '2026-12-23T12:00:00Z', updatedAt: '2026-12-23T12:00:00Z' }], total: 1, page: 1, pageSize: 20 });
    const answer = (currency: string) => ({ ok: true, offering: {}, revision: { offeringId: OFFERING, revision: 2, name: 'Digital Receptionist', currency, currencyDigits: 2, results: calculateOffering(RECEPTIONIST) } });
    offerings.openOfferingAction.mockResolvedValueOnce(answer('USD')).mockResolvedValueOnce(answer('CAD'));
    workspace({ initial: opened() });
    await user.click(screen.getByRole('button', { name: 'Use a saved offering' }));
    await user.click(await screen.findByRole('button', { name: 'Digital Receptionist' }));
    expect(await screen.findByText('Digital Receptionist is priced in USD, not CAD.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Digital Receptionist' }));
    await waitFor(() => expect(screen.getByLabelText('Monthly price')).toHaveValue('302.00'));
    expect(screen.getByText('Digital Receptionist · Revision 2')).toBeInTheDocument();
    type('Monthly price', '350');
    expect(screen.getByText(/Changed from .*302\.00/)).toBeInTheDocument();
  });

  it('saves the figures on screen, keeps a conflict on screen, and names the forecast in the address', async () => {
    const user = userEvent.setup();
    workspace({ initial: opened() });
    expect(window.location.search).toContain(`forecast=${FORECAST}`);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    type('Leads won', '20');
    actions.saveForecastAction.mockResolvedValueOnce({ ok: false, error: 'This forecast was saved elsewhere as revision 2.', code: 'pricing_forecasts.conflict' }).mockResolvedValueOnce({ ok: true, ...opened(2) });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await user.click(screen.getByRole('button', { name: 'Save revision' }));
    expect(await screen.findByText('This forecast was saved elsewhere as revision 2.')).toBeInTheDocument();
    expect(actions.saveForecastAction.mock.calls[0][0]).toMatchObject({ forecastId: FORECAST, expectedRevision: 1, name: 'First niche', reviewed: { customers: 480_000 } });
    await user.click(screen.getByRole('button', { name: 'Save revision' }));
    expect(await screen.findByText('Saved')).toBeInTheDocument();
  });

  it('asks before discarding typed changes', async () => {
    const user = userEvent.setup();
    workspace({ initial: opened() });
    type('Leads won', '20');
    await user.click(screen.getByRole('button', { name: 'Forecast actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Revert changes' }));
    await user.click(await screen.findByRole('button', { name: 'Revert changes' }));
    await waitFor(() => expect(screen.getByLabelText('Leads won')).toHaveValue('10'));
  });

  it('offers no Save without the permission to manage prices, and no offering without Offerings', () => {
    workspace({ mayManage: false, mayUseOfferings: false });
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use a saved offering' })).toBeNull();
  });
});
