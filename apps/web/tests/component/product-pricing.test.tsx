// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseOption } from '../support/select-field';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
const { ProductPricing } = await import('@/features/finance/planning/product-pricing');

afterEach(cleanup);
const items = [
  { id: 'visit', name: 'Visit', unit: 'visit', unitAmountMinor: 14500, currency: 'CAD', createdAt: '' },
  { id: 'usd', name: 'Consultation', unit: 'hour', unitAmountMinor: 10000, currency: 'USD', createdAt: '' },
];
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
/** The work order's example: 10 hours at CA$100, materials CA$0 with a reason, suppliers CA$150, other CA$100. */
function example() {
  for (const [label, value] of [['Labor hours', '10'], ['Cost per hour', '100'], ['Materials', '0'], ['Suppliers', '150'], ['Other direct costs', '100'],
    ['Why is a cost zero?', 'No materials needed for remote setup.'], ['Conservative target margin (%)', '30'], ['Balanced target margin (%)', '50'], ['Premium target margin (%)', '65']]) type(label, value);
}
const comparison = () => within(screen.getByRole('region', { name: 'Strategy comparison' }));
const row = (label: string) => comparison().getByRole('button', { name: label }).closest('tr')!;
const cells = (label: string) => within(row(label)).getAllByRole('cell').map((cell) => cell.textContent);
const bars = () => within(screen.getByRole('group', { name: 'Price build-up' }));

describe('Product pricing', () => {
  it('prices one cost at three margins, rounding up and reading the margin from the rounded price', () => {
    render(<ProductPricing currency="CAD" items={[]} />);
    example();
    expect(screen.getByTestId('labor-subtotal')).toHaveTextContent('CA$1,000.00');
    expect(cells('Conservative')).toEqual(['30%', 'CA$1,785.72', 'CA$535.72', '30%']);
    expect(cells('Balanced')).toEqual(['50%', 'CA$2,500.00', 'CA$1,250.00', '50%']);
    expect(cells('Premium')).toEqual(['65%', 'CA$3,571.43', 'CA$2,321.43', '65%']);
    expect(screen.getByTestId('suggested-price')).toHaveTextContent('CA$2,500.00');
    expect(screen.getByTestId('strategy-insight')).toHaveTextContent('Balanced earns CA$714.28 more gross profit per unit than Conservative.');
  });

  it('keeps the strategy, the bar, the summary and the formula on one selection', () => {
    render(<ProductPricing currency="CAD" items={[]} />);
    example();
    expect(comparison().getByRole('button', { name: 'Balanced' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(bars().getByRole('button', { name: /^Premium: price CA\$3,571\.43/ }));
    expect(comparison().getByRole('button', { name: 'Premium' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('suggested-price')).toHaveTextContent('CA$3,571.43');
    fireEvent.click(screen.getByRole('button', { name: 'How this is calculated' }));
    expect(screen.getByText(/Cost ÷ \(1 − 65%\) = CA\$3,571\.43/)).toBeInTheDocument();
    fireEvent.keyDown(comparison().getByRole('button', { name: 'Premium' }), { key: 'ArrowUp' });
    expect(bars().getByRole('button', { name: /^Balanced:/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('leaves the selection alone while a target is edited or focused', () => {
    render(<ProductPricing currency="CAD" items={[]} />);
    example();
    fireEvent.focus(screen.getByLabelText('Premium target margin (%)'));
    type('Premium target margin (%)', '70');
    type('Conservative target margin (%)', '25');
    expect(comparison().getByRole('button', { name: 'Balanced' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('suggested-price')).toHaveTextContent('CA$2,500.00');
  });

  it('keeps a missing cost unknown, never zero, and asks why a cost is zero', () => {
    render(<ProductPricing currency="CAD" items={[]} />);
    expect(screen.getByTestId('suggested-price')).toHaveTextContent('Unknown');
    example();
    type('Materials', '');
    expect(screen.getByTestId('suggested-price')).toHaveTextContent('Unknown');
    expect(screen.getByText('Unknown until every cost is entered.')).toBeVisible();
    type('Materials', '0');
    type('Why is a cost zero?', '');
    expect(screen.getByText(/Explain each zero-cost/)).toBeVisible();
    expect(screen.getByTestId('suggested-price')).toHaveTextContent('Unknown');
  });

  it('flags only the strategy whose margin is invalid; the others stay priced', () => {
    render(<ProductPricing currency="CAD" items={[]} />);
    example();
    type('Premium target margin (%)', '100');
    expect(screen.getByLabelText('Premium target margin (%)')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Balanced target margin (%)')).not.toHaveAttribute('aria-invalid');
    expect(cells('Premium')[1]).toBe('Unknown');
    expect(cells('Balanced')[1]).toBe('CA$2,500.00');
  });

  it('compares with the catalog without changing it and refuses another currency', async () => {
    const before = structuredClone(items);
    render(<ProductPricing currency="CAD" items={items} />);
    example();
    await chooseOption(screen.getByLabelText('Compare with catalog item'), 'visit');
    expect(screen.getByText(/Catalog .*145\.00 per visit/)).toBeVisible();
    expect(cells('Balanced')[4]).toContain('2,355.00');
    expect(screen.getByTestId('strategy-insight')).toHaveTextContent('per visit');
    await chooseOption(screen.getByLabelText('Compare with catalog item'), 'usd');
    expect(screen.getByText(/Different currencies/)).toBeVisible();
    expect(cells('Balanced')[4]).toBe('Not comparable');
    expect(items).toEqual(before);
  });

  it('names the amounts a currency change would clear, and keeps them when cancelled', async () => {
    render(<ProductPricing currency="CAD" items={[]} />);
    example();
    await chooseOption(screen.getByLabelText('Currency'), 'JPY');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Cost per hour, Materials, Suppliers and Other direct costs are in CAD and will be cleared/)).toBeVisible();
    fireEvent.click(dialog.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Suppliers')).toHaveValue('150');
    await chooseOption(screen.getByLabelText('Currency'), 'JPY');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Change currency' }));
    expect(screen.getByLabelText('Suppliers')).toHaveValue('');
    expect(screen.getByLabelText('Labor hours')).toHaveValue('10');
    expect(screen.getByLabelText('Balanced target margin (%)')).toHaveValue('50');
    expect(screen.getByTestId('suggested-price')).toHaveTextContent('Unknown');
  });

  it('says the estimate is not saved, and clears it only once confirmed', async () => {
    render(<ProductPricing currency={null} items={[]} />);
    expect(screen.queryByText('Not saved')).toBeNull();
    await chooseOption(screen.getByLabelText('Currency'), 'CAD');
    example();
    expect(screen.getByText('Not saved')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Labor hours')).toHaveValue('10');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear estimate' }));
    expect(screen.getByLabelText('Labor hours')).toHaveValue('');
    expect(screen.queryByText('Not saved')).toBeNull();
  });
});
