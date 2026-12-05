import { describe, expect, it } from 'vitest';
import { studioBookingState } from '@/lib/application/studio/studio-overview';
import { studioAttentionHref, studioBookingDestination } from '@/features/studio/studio-destinations';

/**
 * Studio Home's entry points (`docs/surfaces/studio.md`): booking readiness is the first missing step,
 * and each state opens the place that fixes it. Studio → Booking used to open Work types on whatever
 * type came first, often on its Workflow tab; these pin that it never does.
 */
const ORG = 'org-1';
const base = `/organizations/${ORG}`;
const manager = ['organization.manage', 'feature.manage', 'field.manage'];

describe('booking readiness', () => {
  it('names the first missing step', () => {
    expect(studioBookingState({ moduleUsable: false, bookableTypeCount: 2, slug: 'shop' }).state).toBe('off');
    expect(studioBookingState({ moduleUsable: true, bookableTypeCount: 0, slug: null }).state).toBe('no-types');
    expect(studioBookingState({ moduleUsable: true, bookableTypeCount: 1, slug: null }).state).toBe('no-address');
    expect(studioBookingState({ moduleUsable: true, bookableTypeCount: 3, slug: 'shop' })).toEqual({ state: 'ready', bookableTypeCount: 3, publicPath: '/book/shop' });
  });

  it('gives a public page only when booking is ready', () => {
    expect(studioBookingState({ moduleUsable: true, bookableTypeCount: 0, slug: 'shop' }).publicPath).toBeNull();
  });
});

describe('Studio → Booking', () => {
  const at = (state: 'off' | 'no-types' | 'no-address' | 'ready', capabilities = manager) => studioBookingDestination(ORG, { state, bookableTypeCount: 1, publicPath: state === 'ready' ? '/book/shop' : null }, capabilities);

  it('opens the step that is missing, never an arbitrary work type', () => {
    expect(at('off')).toEqual({ value: 'Off', href: `${base}/settings/features` });
    expect(at('no-types')).toEqual({ value: 'No bookable types', href: `${base}/work/configuration?tab=booking` });
    expect(at('no-address')).toEqual({ value: 'No public address', href: `${base}/settings/domains#booking-address` });
    expect(at('ready')).toEqual({ value: '1 bookable type', href: `${base}/work/configuration?tab=booking` });
    for (const state of ['off', 'no-types', 'no-address', 'ready'] as const) {
      expect(at(state).href).not.toMatch(/type=|tab=(workflow|general)/);
    }
  });

  it('offers no destination the member cannot open, and still states the value', () => {
    expect(at('off', ['field.manage'])).toEqual({ value: 'Off', href: undefined });
    expect(at('no-types', ['organization.manage'])).toEqual({ value: 'No bookable types', href: undefined });
    expect(at('no-address', ['field.manage'])).toEqual({ value: 'No public address', href: undefined });
  });

  it('sends a booking attention item where the summary goes', () => {
    const booking = { state: 'no-address' as const, bookableTypeCount: 1, publicPath: null };
    expect(studioAttentionHref(ORG, 'booking-no-address', booking, manager)).toBe(studioBookingDestination(ORG, booking, manager).href);
    expect(studioAttentionHref(ORG, 'website-stale-draft', booking, manager)).toBe(`${base}/studio/website?panel=history`);
    expect(studioAttentionHref(ORG, 'form-unpublished', booking, manager)).toBe(`${base}/studio/forms`);
  });
});
