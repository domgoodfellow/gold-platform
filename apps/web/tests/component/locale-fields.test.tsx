// @vitest-environment jsdom
import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CurrencyField, TimeZoneField } from '@/features/locale/locale-fields';

afterEach(() => vi.restoreAllMocks());

it('hydrates differing ICU catalogues and retains a saved timezone absent from offered values', async () => {
  const values = vi.spyOn(Intl, 'supportedValuesOf');
  values.mockImplementation((key) => key === 'currency' ? ['EUR', 'ANG'] : ['Europe/Amsterdam']);
  const fields = <><TimeZoneField defaultValue="UTC" /><CurrencyField defaultValue="EUR" /></>;
  const container = document.createElement('div');
  container.innerHTML = renderToString(fields);
  document.body.append(container);
  // The browser has a different CLDR snapshot from the server.
  values.mockImplementation((key) => key === 'currency' ? ['EUR', 'XCG'] : ['Europe/Amsterdam', 'Europe/Kyiv']);
  const recover = vi.fn();
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(container, fields, { onRecoverableError: recover }); });
  expect(recover).not.toHaveBeenCalled();
  expect((container.querySelector('[name="timezone"]') as HTMLInputElement).value).toBe('UTC');
  expect((container.querySelector('[name="currency"]') as HTMLInputElement).value).toBe('EUR');
  await act(async () => root.unmount());
  container.remove();
});

it('draws the same select before and after hydration, disabled until it can be used', async () => {
  vi.spyOn(Intl, 'supportedValuesOf').mockImplementation((key) => key === 'currency' ? ['CAD', 'EUR'] : ['Europe/Amsterdam']);
  const fields = <><TimeZoneField defaultValue="UTC" /><CurrencyField id="currency" value="EUR" onChange={() => {}} /></>;
  const container = document.createElement('div');
  container.innerHTML = renderToString(fields);
  document.body.append(container);
  // Before hydration there is no text box a person could type into and lose: each is the select, disabled.
  expect(container.querySelector('input[type="text"]:not([data-slot="select-field-value"])')).toBeNull();
  const serverCurrency = container.querySelector('#currency') as HTMLElement;
  expect(serverCurrency.getAttribute('role')).toBe('combobox');
  expect(serverCurrency.hasAttribute('disabled') || serverCurrency.getAttribute('aria-disabled') === 'true' || serverCurrency.hasAttribute('data-disabled')).toBe(true);
  expect(serverCurrency.textContent).toContain('EUR');
  let root: ReturnType<typeof hydrateRoot>;
  await act(async () => { root = hydrateRoot(container, fields); });
  // Hydration enables the very same element instead of swapping it, so focus and position are kept.
  const hydrated = container.querySelector('#currency') as HTMLElement;
  expect(hydrated).toBe(serverCurrency);
  expect(hydrated.hasAttribute('disabled') || hydrated.getAttribute('aria-disabled') === 'true' || hydrated.hasAttribute('data-disabled')).toBe(false);
  expect((container.querySelector('[name="currency"]') as HTMLInputElement).value).toBe('EUR');
  await act(async () => root.unmount());
  container.remove();
});
