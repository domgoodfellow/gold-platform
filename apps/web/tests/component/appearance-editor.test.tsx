// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppStyleControls, DisplayPreferences } from '@/features/appearance/appearance-editor';
import { updateAppearanceAction } from '@/features/account/actions';
import type { OrganizationDesignDefaults } from '@/lib/design-system';
import { chooseOption, fieldValue } from '../support/select-field';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('@/features/account/actions', () => ({ updateAppearanceAction: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => cleanup());
beforeEach(() => { vi.clearAllMocks(); });

it('offers a person comfort only: theme, density and motion, never the business’s look (ADR-081)', () => {
  render(<DisplayPreferences saved={{}} inheritLabel="Same as business" />);
  for (const label of ['Theme', 'Density', 'Motion']) expect(screen.getByLabelText(label)).toBeInTheDocument();
  for (const label of ['Shape', 'Background']) expect(screen.queryByLabelText(label)).toBeNull();
  expect(screen.queryByRole('group', { name: 'Visual style' })).toBeNull();
  expect(screen.getByLabelText('Density')).toHaveTextContent('Same as business');
});

it('saves each choice as it is made, with the others as they were', async () => {
  vi.mocked(updateAppearanceAction).mockResolvedValueOnce({ selection: { appearance: 'dark', density: 'compact' } });
  render(<DisplayPreferences saved={{ density: 'compact' }} />);
  await chooseOption(screen.getByLabelText('Theme'), 'dark');
  await waitFor(() => expect(updateAppearanceAction).toHaveBeenCalledWith({ appearance: 'dark', density: 'compact' }));
  await waitFor(() => expect(refresh).toHaveBeenCalled());
  expect(fieldValue(screen.getByLabelText('Theme'))).toBe('dark');
});

it('goes back to what is saved, and says why, when a choice could not be saved', async () => {
  vi.mocked(updateAppearanceAction).mockResolvedValue({ error: 'Save refused. Try again.' });
  render(<DisplayPreferences saved={{ appearance: 'light' }} />);
  await chooseOption(screen.getByLabelText('Theme'), 'dark');
  expect(await screen.findByRole('alert')).toHaveTextContent('Save refused. Try again.');
  await waitFor(() => expect(fieldValue(screen.getByLabelText('Theme'))).toBe('light'));
  expect(refresh).not.toHaveBeenCalled();
});

it('draws the business’s style as one radio group with its shape, density and background', async () => {
  function Host() {
    const [draft, setDraft] = useState<OrganizationDesignDefaults>({ background: 'grid' });
    return <><AppStyleControls draft={draft} change={(key, value) => setDraft((current) => ({ ...current, [key]: value }))} /><output>{JSON.stringify(draft)}</output></>;
  }
  const user = userEvent.setup(); render(<Host />);
  const group = screen.getByRole('group', { name: 'Visual style' });
  expect(within(group).getAllByRole('radio').map((radio) => radio.closest('label')!.textContent)).toEqual(['Platform default', 'Minimal', 'Layered', 'Expressive']);
  await user.click(within(group).getByRole('radio', { name: 'Layered' }));
  await user.keyboard('{ArrowRight}');
  expect(within(group).getByRole('radio', { name: 'Expressive' })).toBeChecked();
  await chooseOption(screen.getByLabelText('Shape'), 'square');
  await chooseOption(screen.getByLabelText('Background'), 'none');
  expect(JSON.parse(screen.getByRole('status').textContent!)).toEqual({ preset: 'expressive', shape: 'square' });
});
