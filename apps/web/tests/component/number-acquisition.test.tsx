// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';
import { NumberRowActions } from '@/features/administration/organizations/numbers';
import { criteriaFromParams } from '@/lib/domain/providers/number-search';
import type { AcquisitionResults } from '@/lib/application/administration/number-acquisition';
import type { AcquisitionNumber } from '@/lib/domain/providers/telephony-management';

vi.mock('next/navigation', () => ({ usePathname: () => '/buy', useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('next/form', () => ({ default: ({ children, action, ...props }: { children: ReactNode; action: string }) => <form action={action} {...props}>{children}</form> }));
vi.mock('@/features/administration/organizations/actions', () => ({
  purchaseNumberAction: vi.fn(),
  registerNumberAction: vi.fn(),
  configureNumberAction: vi.fn(),
  releaseNumberAction: vi.fn(),
}));

const { NumberCriteriaForm } = await import('@/features/administration/organizations/number-criteria');
const { NumberResults, describeCriteria } = await import('@/features/administration/organizations/number-results');

beforeEach(() => vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} }));
afterEach(cleanup);

const TODAY = '2026-12-09';
const number = (e164: string, blocker: string | null = null): AcquisitionNumber => ({
  e164, friendlyName: null, locality: 'Montreal', region: 'QC', rateCenter: null, postalCode: null,
  addressRequirements: blocker ? 'local' : 'none', capabilities: { voice: true, sms: true, mms: false }, areaCode: e164.slice(2, 5), blocker,
});
const price = { status: 'stated' as const, monthly: '1.15', currency: 'USD' };
const rate = { base: 'USD', quote: 'CAD', rate: '1.4256', observedOn: '2026-12-08', source: 'Bank of Canada FXUSDCAD', importedAt: '2026-12-08T21:00:00Z' };

function results(search: AcquisitionResults['search'], estimate: AcquisitionResults['estimate'] = null): AcquisitionResults {
  return { search, estimate, operatingCurrency: 'CAD' };
}

function show(params: Record<string, string>, result: AcquisitionResults) {
  const criteria = criteriaFromParams({ country: 'CA', type: 'local', ...params });
  return render(<NumberResults results={result} criteria={criteria} today={TODAY} organizationId="org" pathname="/buy" returnHref="/back" />);
}

describe('number acquisition results', () => {
  it('formats the purchase display and confirmation while keeping the submitted telephone value raw', async () => {
    const user = userEvent.setup();
    const { container } = show({ province: 'ON', code: '416' }, results({ status: 'searched', equivalentsSearched: false, alternatives: [], price, checkedAt: '2026-12-09T15:41:00Z', searched: [], numbers: [number('+14165550176')] }));
    expect(screen.getAllByText('(416)555-0176').length).toBeGreaterThan(0);
    for (const field of container.querySelectorAll<HTMLInputElement>('input[name="e164"]')) expect(field.value).toBe('+14165550176');
    const button = screen.getAllByRole('button', { name: /^Buy / })[0];
    await user.click(button);
    expect(screen.getByRole('dialog').textContent).toContain('(416)555-0176');
    expect(screen.getByRole('dialog').textContent).not.toContain('+14165550176');
  });
  it('formats release confirmation without changing the carrier identifier submitted', async () => {
    const user = userEvent.setup();
    const { container } = render(<NumberRowActions organizationId="org" numberSid="PN-public-id" e164="+14165550176" finding="ready" assignments={1} />);
    await user.click(screen.getByRole('button', { name: /^Release$/ }));
    expect(screen.getByRole('dialog').textContent).toContain('(416)555-0176');
    expect(container.querySelector<HTMLInputElement>('input[name="numberSid"]')?.value).toBe('PN-public-id');
  });
  it('shows each number with its place, code, capabilities and the estimate beside Twilio’s own price', () => {
    show(
      { province: 'QC', region: 'qc-montreal', code: '514' },
      results(
        { status: 'searched', equivalentsSearched: true, alternatives: [], price, checkedAt: '2026-12-09T15:41:00Z', searched: [], numbers: [number('+14385550101'), number('+12635550102', 'Needs an address in its country')] },
        { status: 'estimated', original: { amount: '1.15', currency: 'USD' }, converted: { amount: '1.64', currency: 'CAD' }, rate, stale: false },
      ),
    );
    expect(screen.getByText('No 514 numbers are available. Showing 438 and 263, which serve the same place.')).toBeInTheDocument();
    const table = screen.getAllByRole('table')[0];
    expect(within(table).getAllByText('≈ $1.64').length).toBe(2);
    expect(within(table).getAllByText('US$1.15').length).toBe(2);
    expect(within(table).getByText('Needs an address in its country')).toBeInTheDocument();
    // One purchase offered, for the number that can be bought here (the table; phones show the same rows as cards).
    expect(within(table).getAllByRole('button', { name: /^Buy / })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'About the CAD estimate' })).toBeInTheDocument();
  });

  it('shows no price at all when nothing is available, and offers wider places as searches', () => {
    show(
      { province: 'QC', region: 'qc-montreal', code: '514', digits: '55' },
      results({
        status: 'searched', equivalentsSearched: true, numbers: [], price, checkedAt: '2026-12-09T15:41:00Z', searched: [],
        alternatives: [{ areaCode: '450', serves: ['Suburban Montréal'], places: ['Laval'], found: 12, criteria: criteriaFromParams({ country: 'CA', type: 'local', province: 'QC', region: 'qc-suburban', code: '450', digits: '55' }) }],
      }),
    );
    expect(screen.getByText('No numbers available')).toBeInTheDocument();
    expect(screen.getByText('Local · Metro Montréal (514, 438, 263) · voice · containing 55')).toBeInTheDocument();
    expect(screen.queryByText(/\$1/)).toBeNull();
    expect(screen.getByRole('link', { name: '450 · Laval (12)' })).toHaveAttribute('href', '/buy?country=CA&type=local&province=QC&region=qc-suburban&code=450&digits=55');
    expect(screen.getByRole('link', { name: 'Without the digits 55' })).toHaveAttribute('href', '/buy?country=CA&type=local&province=QC&region=qc-montreal&code=514');
    expect(screen.getByRole('link', { name: 'Anywhere in Quebec' })).toHaveAttribute('href', '/buy?country=CA&type=local&province=QC&digits=55');
  });

  it('tells a carrier failure, a partial answer, an unoffered type and an unreadable price apart', () => {
    const { unmount } = show({ province: 'NU' }, results({ status: 'unavailable', error: 'Twilio could not be reached: ConnectTimeout' }));
    expect(screen.getByText('Twilio could not be searched')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Search again' })).toBeInTheDocument();
    unmount();

    const partial = show(
      { province: 'ON', region: 'on-toronto' },
      results({
        status: 'searched', equivalentsSearched: false, alternatives: [], price: { status: 'unreadable', error: 'Twilio refused the request (500)' }, checkedAt: '2026-12-09T15:41:00Z',
        searched: [{ areaCode: '647', found: null, error: 'Twilio could not be reached: ConnectTimeout' }],
        numbers: [number('+14375550113', 'No price stated')],
      }),
    );
    expect(screen.getByText('Some searches did not answer')).toBeInTheDocument();
    expect(screen.getByText('647: Twilio could not be reached: ConnectTimeout')).toBeInTheDocument();
    expect(screen.getByText(/price could not be read/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Buy / })).toBeNull();
    partial.unmount();

    show({ type: 'mobile' }, results({ status: 'type_not_offered', offeredTypes: ['local', 'toll_free'] }));
    expect(screen.getByText('Twilio offers no mobile numbers in Canada')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Search toll-free' })).toHaveAttribute('href', '/buy?country=CA&type=toll_free');
  });

  it('marks an out-of-date rate and says when there is no estimate', () => {
    const { unmount } = show(
      { province: 'ON', code: '416' },
      results(
        { status: 'searched', equivalentsSearched: false, alternatives: [], price, checkedAt: '2026-12-09T15:41:00Z', searched: [], numbers: [number('+14165550100')] },
        { status: 'estimated', original: { amount: '1.15', currency: 'USD' }, converted: { amount: '1.64', currency: 'CAD' }, rate, stale: true },
      ),
    );
    expect(screen.getByText(/^CAD estimates use an out-of-date rate, from .*8.*2026\.$/)).toBeInTheDocument();
    unmount();
    show(
      { province: 'ON', code: '416' },
      results(
        { status: 'searched', equivalentsSearched: false, alternatives: [], price, checkedAt: '2026-12-09T15:41:00Z', searched: [], numbers: [number('+14165550100')] },
        { status: 'unavailable', original: { amount: '1.15', currency: 'USD' }, target: 'CAD', reason: 'unavailable', detail: null },
      ),
    );
    expect(screen.getByText('No CAD estimate: the exchange rate could not be read. Prices are Twilio’s, in USD.')).toBeInTheDocument();
    expect(screen.getAllByText('US$1.15').length).toBeGreaterThan(0);
  });
});

describe('the criteria form', () => {
  it('starts from exactly what was asked, so an empty answer or a retry keeps it', () => {
    const criteria = criteriaFromParams({ country: 'CA', type: 'local', province: 'QC', region: 'qc-montreal', code: '438', digits: '55', postal: 'H2X', near: '+15145550142', sms: '1' });
    const { container } = render(<NumberCriteriaForm criteria={criteria} offeredTypes={['local', 'toll_free']} problems={[]} today={TODAY} />);
    const value = (name: string) => (container.querySelector(`[name="${name}"]`) as HTMLInputElement | null)?.value;
    expect([value('country'), value('type'), value('province'), value('region'), value('code'), value('digits'), value('postal')]).toEqual(['CA', 'local', 'QC', 'qc-montreal', '438', '55', 'H2X']);
    expect(value('near')).toBe('+15145550142');
    expect(screen.getByRole('textbox', { name: /^Near this number/ })).toHaveValue('(514)555-0142');
    expect(container.querySelector('[name="city"]')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Voice' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Voice' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'SMS' })).toBeChecked();
  });

  it('shows a problem beside the field it belongs to', () => {
    const criteria = criteriaFromParams({ country: 'CA', type: 'local', province: 'QC', region: 'qc-montreal', code: '416' });
    const { container } = render(<NumberCriteriaForm criteria={criteria} offeredTypes={['local', 'mobile']} problems={[{ field: 'areaCode', message: '416 does not serve Metro Montréal.' }]} today={TODAY} />);
    expect(screen.getByText('416 does not serve Metro Montréal.')).toBeInTheDocument();
    // What was asked stays in the field, even though it is not one of the region's codes.
    expect((container.querySelector('[name="code"]') as HTMLInputElement).value).toBe('416');
  });

  it('describes a search in words for the empty state', () => {
    expect(describeCriteria(criteriaFromParams({ country: 'CA', type: 'local', province: 'AB', region: 'ab-south', sms: '1' }), TODAY)).toBe(
      'Local · Southern Alberta (403) · voice and SMS',
    );
  });
});
