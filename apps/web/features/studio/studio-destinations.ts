import type { StudioBooking } from '@/lib/application/studio/studio-overview';

/**
 * Where each Studio Home entry point goes, in one place, so a summary, an attention item and a public
 * surface that name the same concern open the same destination. A destination is offered only to a
 * member whose role opens it; otherwise the value is shown without a link.
 *
 * Booking opens the step that is missing, never an arbitrary work type: the feature switch while
 * booking is off, the booking view of Work types while no type is offered online, the public booking
 * address while there is none, and booking management once it is set up.
 */
export type StudioDestination = { value: string; href?: string };

export function studioBookingDestination(organizationId: string, booking: StudioBooking, capabilities: readonly string[]): StudioDestination {
  const base = `/organizations/${organizationId}`;
  const may = (capability: string) => capabilities.includes(capability);
  const management = may('field.manage') ? `${base}/work/configuration?tab=booking` : undefined;
  switch (booking.state) {
    case 'off': return { value: 'Off', href: may('feature.manage') ? `${base}/settings/features` : undefined };
    case 'no-types': return { value: 'No bookable types', href: management };
    case 'no-address': return { value: 'No public address', href: may('organization.manage') ? `${base}/settings/domains#booking-address` : undefined };
    case 'ready': return { value: `${booking.bookableTypeCount} bookable ${booking.bookableTypeCount === 1 ? 'type' : 'types'}`, href: management };
  }
}

/** Where a Needs attention or Suggestions item is resolved. */
export function studioAttentionHref(organizationId: string, key: string, booking: StudioBooking, capabilities: readonly string[]): string | undefined {
  const base = `/organizations/${organizationId}`;
  if (key.startsWith('website-client:')) return `${base}/studio/website?site=${key.slice('website-client:'.length)}`;
  if (key.startsWith('website')) return `${base}/studio/website${key === 'website-stale-draft' ? '?panel=history' : ''}`;
  if (key.startsWith('form')) return `${base}/studio/forms`;
  if (key.startsWith('booking')) return studioBookingDestination(organizationId, booking, capabilities).href;
  if (key === 'brand-logo') return `${base}/settings/branding`;
  if (key === 'profile-incomplete') return `${base}/settings/public-profile`;
  return undefined;
}
