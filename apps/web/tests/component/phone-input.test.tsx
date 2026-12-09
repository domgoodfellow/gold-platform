// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PhoneInput } from '@/components/controls/phone-input';

afterEach(cleanup);

describe('phone entry presentation', () => {
  it('shows formatted text while submitting the canonical number, including after editing', () => {
    const { container } = render(<form><PhoneInput aria-label="Phone" name="phone" defaultValue="+14165550176" /></form>);
    const input = screen.getByRole('textbox', { name: 'Phone' });
    const form = container.querySelector('form')!;
    expect(input).toHaveValue('(416)555-0176');
    expect(new FormData(form).get('phone')).toBe('+14165550176');
    fireEvent.focus(input);
    expect(input).toHaveValue('(416)555-0176');
    fireEvent.change(input, { target: { value: '+16135550199' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('(613)555-0199');
    expect(new FormData(form).getAll('phone')).toEqual(['+16135550199']);
    act(() => form.reset());
    expect(input).toHaveValue('(416)555-0176');
    expect(new FormData(form).get('phone')).toBe('+14165550176');
  });
  it('applies storage length limits to canonical numbers rather than their international spacing', () => {
    const { container } = render(<form><PhoneInput aria-label="Phone" name="phone" defaultValue="+44 (20) 7946 0000" maxLength={16} /></form>);
    expect((screen.getByLabelText('Phone') as HTMLInputElement).checkValidity()).toBe(true);
    expect(new FormData(container.querySelector('form')!).get('phone')).toBe('+442079460000');
  });

  it('keeps disabled values out of submissions and retains the accessible label', () => {
    const { container } = render(<form><label htmlFor="phone">Phone</label><PhoneInput id="phone" name="phone" defaultValue="+14165550176" disabled /></form>);
    expect(screen.getByLabelText('Phone')).toBeDisabled();
    expect(new FormData(container.querySelector('form')!).has('phone')).toBe(false);
  });

  it('preserves international and incomplete values during display and submission', () => {
    const { rerender, container } = render(<form><PhoneInput aria-label="Phone" name="phone" value="+442079460000" /></form>);
    expect(screen.getByLabelText('Phone')).toHaveValue('+442079460000');
    rerender(<form><PhoneInput aria-label="Phone" name="phone" value="+1416" /></form>);
    expect(screen.getByLabelText('Phone')).toHaveValue('+1416');
    expect(new FormData(container.querySelector('form')!).get('phone')).toBe('+1416');
  });

  it('validates the normalized value for international and domestic input rather than the preview', () => {
    const pattern = '\\+[1-9][0-9]{7,14}';
    const { rerender } = render(<PhoneInput aria-label="Phone" value="+14165550176" pattern={pattern} required />);
    expect((screen.getByLabelText('Phone') as HTMLInputElement).checkValidity()).toBe(true);
    rerender(<PhoneInput aria-label="Phone" value="4165550176" pattern={pattern} required />);
    expect((screen.getByLabelText('Phone') as HTMLInputElement).checkValidity()).toBe(true);
    rerender(<PhoneInput aria-label="Phone" value="12345" pattern={pattern} required />);
    expect((screen.getByLabelText('Phone') as HTMLInputElement).checkValidity()).toBe(false);
    rerender(<PhoneInput aria-label="Phone" value="" pattern={pattern} required />);
    expect((screen.getByLabelText('Phone') as HTMLInputElement).checkValidity()).toBe(false);
  });
  it('keeps the caret and domestic edit text while submitting canonical E.164', () => {
    const { container } = render(<form><PhoneInput name="phone" aria-label="Phone" defaultValue="4385035265" required /></form>);
    const input = screen.getByLabelText('Phone') as HTMLInputElement;
    expect(input).toHaveValue('(438)503-5265');
    fireEvent.focus(input);
    expect(input).toHaveValue('(438)503-5265');
    input.setSelectionRange(3, 3);
    fireEvent.change(input, { target: { value: '438 503 5265', selectionStart: 4, selectionEnd: 4 } });
    expect(input).toHaveValue('438 503 5265');
    expect(input.selectionStart).toBe(4);
    expect(new FormData(container.querySelector('form')!).get('phone')).toBe('+14385035265');
    fireEvent.blur(input);
    expect(input.checkValidity()).toBe(true);
  });
});
