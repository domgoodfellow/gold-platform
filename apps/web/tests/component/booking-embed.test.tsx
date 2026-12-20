// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BookingForm } from '@/features/booking/booking-form';
import { PublicBookingAddressForm } from '@/features/public-profile/public-booking-address-form';
import { bookingEmbedSnippet } from '@/lib/domain/booking/embed';

/**
 * Booking on a website the business keeps elsewhere: the embed code Settings hands out, and a
 * booking taken inside the embed, which is confirmed where the visitor is instead of on the
 * confirmation page a framed page cannot reach.
 */

const actions = vi.hoisted(() => ({
  bookAction: vi.fn(async (...args: [unknown, FormData]) => { void args; return { error: null, booked: { startsAt: '2026-12-21T15:00:00.000Z' } }; }),
  updatePublicBookingAddressAction: vi.fn(async () => ({ error: null })),
}));
vi.mock('@/features/booking/booking-actions', () => ({ bookAction: actions.bookAction }));
vi.mock('@/features/settings/organization-actions', () => ({ updatePublicBookingAddressAction: actions.updatePublicBookingAddressAction }));

const SLOT = { startsAt: '2026-12-21T15:00:00.000Z', endsAt: '2026-12-21T15:30:00.000Z' };

beforeEach(() => { actions.bookAction.mockClear(); });
afterEach(cleanup);

describe('the booking embed', () => {
  it('gives a snippet that loads the shared embed script and names only the booking address', () => {
    expect(bookingEmbedSnippet('https://app.example', 'acme-plumbing')).toBe(
      '<div data-gildops-booking="acme-plumbing"></div><script async src="https://app.example/embed.js"></script>',
    );
  });

  it('confirms a booking in place, naming what was booked and when, in the business’s time zone', async () => {
    const user = userEvent.setup();
    render(<BookingForm slug="acme" embedded typeName="Boiler service" organizationId="o1" typeId="t1" slots={[SLOT]} timeZone="America/Toronto" />);
    await user.click(screen.getByRole('button', { name: '10:00' }));
    await user.type(screen.getByPlaceholderText('Your name'), 'Sam');
    await user.type(screen.getByPlaceholderText('Email'), 'sam@example.test');
    await user.click(screen.getByRole('button', { name: 'Book 10:00' }));

    const data = actions.bookAction.mock.calls[0]![1];
    expect(data.get('embedded')).toBe('true');
    expect(data.get('startsAt')).toBe(SLOT.startsAt);
    const status = await screen.findByRole('status');
    expect(status.textContent).toContain('Booked');
    // 10:00 in Toronto is 15:00 UTC. ICU versions differ on the comma after the weekday.
    expect(status.textContent).toMatch(/Boiler service, Monday,? 21 December 2026 at 10:00/);
  });

  it('marks nothing as embedded on the public booking page itself', async () => {
    const user = userEvent.setup();
    render(<BookingForm slug="acme" organizationId="o1" typeId="t1" slots={[SLOT]} timeZone="America/Toronto" />);
    await user.click(screen.getByRole('button', { name: '10:00' }));
    await user.type(screen.getByPlaceholderText('Your name'), 'Sam');
    await user.type(screen.getByPlaceholderText('Email'), 'sam@example.test');
    await user.click(screen.getByRole('button', { name: 'Book 10:00' }));
    expect(actions.bookAction.mock.calls[0]![1].get('embedded')).toBeNull();
  });
});

describe('the public booking address in Settings', () => {
  it('hands out the embed code and the booking domain once booking is live', () => {
    render(<PublicBookingAddressForm organizationId="o1" slug="acme" hasBookableType origin="https://app.example" bookingHostname="book.acme.example" />);
    expect((screen.getByLabelText('Booking embed code') as HTMLInputElement).value).toBe(bookingEmbedSnippet('https://app.example', 'acme'));
    expect((screen.getByLabelText('Booking link on your domain') as HTMLInputElement).value).toBe('https://book.acme.example');
  });

  it('offers no embed code before anything can be booked', () => {
    render(<PublicBookingAddressForm organizationId="o1" slug="acme" hasBookableType={false} origin="https://app.example" />);
    expect(screen.queryByLabelText('Booking embed code')).toBeNull();
    expect(screen.queryByLabelText('Booking link on your domain')).toBeNull();
  });
});
