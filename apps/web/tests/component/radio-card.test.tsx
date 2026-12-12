// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { useState } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RadioCard } from '@/components/controls/selectable-card';

afterEach(cleanup);

/** A choice of three, one with a picture holding real controls: the shape of the layout samples. */
function Choice({ unavailable, disabled = false }: { unavailable?: string; disabled?: boolean } = {}) {
  const [value, setValue] = useState('a');
  return (
    <fieldset disabled={disabled}>
      <legend>Layout</legend>
      {(['a', 'b', 'c'] as const).map((key) => (
        <RadioCard key={key} name="layout" value={key} checked={value === key} onChange={() => setValue(key)} label={`Option ${key.toUpperCase()}`} disabled={key === unavailable}
          preview={key === 'b' ? <nav aria-label="Sample"><a href="/crm">CRM</a><button type="button">Switch</button><input aria-label="Search" /></nav> : undefined} />
      ))}
    </fieldset>
  );
}

describe('a radio card', () => {
  it('names each option by its label alone, once', () => {
    render(<Choice />);
    const group = screen.getByRole('group', { name: 'Layout' });
    expect(within(group).getAllByRole('radio').map((radio) => radio.getAttribute('aria-labelledby') ? document.getElementById(radio.getAttribute('aria-labelledby')!)!.textContent : null)).toEqual(['Option A', 'Option B', 'Option C']);
    for (const name of ['Option A', 'Option B', 'Option C']) expect(within(group).getAllByRole('radio', { name })).toHaveLength(1);
  });

  it('draws the selected fill and border on the checked card only', async () => {
    render(<Choice />);
    const card = (name: string) => screen.getByRole('radio', { name }).closest('[data-slot=radio-card]')!;
    expect(card('Option A')).toHaveAttribute('data-state', 'checked');
    expect(card('Option A').className).toContain('bg-selected');
    expect(card('Option B').className).not.toContain('bg-selected');
    await userEvent.click(screen.getByText('Option B'));
    expect(card('Option B')).toHaveAttribute('data-state', 'checked');
    expect(card('Option A')).toHaveAttribute('data-state', 'unchecked');
  });

  it('moves the selection with the arrow keys and shows focus on the card', async () => {
    render(<Choice />);
    const user = userEvent.setup();
    await user.tab();
    expect(screen.getByRole('radio', { name: 'Option A' })).toHaveFocus();
    expect(screen.getByRole('radio', { name: 'Option A' }).closest('[data-slot=radio-card]')!.className).toContain('has-[:focus-visible]:outline-2');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Option B' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Option B' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Option C' })).toBeChecked();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(screen.getByRole('radio', { name: 'Option A' })).toBeChecked();
  });

  it('skips a disabled option with the arrow keys and refuses a click on it', async () => {
    render(<Choice unavailable="b" />);
    const user = userEvent.setup();
    const optionB = screen.getByRole('radio', { name: 'Option B' });
    expect(optionB).toBeDisabled();
    expect(optionB.closest('[data-slot=radio-card]')!.className).toContain('has-disabled:opacity-60');
    await user.click(screen.getByText('Option B'));
    expect(screen.getByRole('radio', { name: 'Option A' })).toBeChecked();
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Option C' })).toBeChecked();
  });

  it('disables every option when its fieldset is disabled', () => {
    render(<Choice disabled />);
    for (const name of ['Option A', 'Option B', 'Option C']) expect(screen.getByRole('radio', { name })).toBeDisabled();
  });

  it('keeps the preview out of reach: inert, hidden, nothing focusable or named inside', () => {
    render(<Choice />);
    const preview = document.querySelector('[data-slot=radio-card-preview]')!;
    expect(preview).toHaveAttribute('inert');
    expect(preview).toHaveAttribute('aria-hidden', 'true');
    expect(within(screen.getByRole('group', { name: 'Layout' })).queryAllByRole('link')).toHaveLength(0);
    expect(within(screen.getByRole('group', { name: 'Layout' })).queryAllByRole('button')).toHaveLength(0);
    expect(within(screen.getByRole('group', { name: 'Layout' })).queryAllByRole('navigation')).toHaveLength(0);
  });
});
