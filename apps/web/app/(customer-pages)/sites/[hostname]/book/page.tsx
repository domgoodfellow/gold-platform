import { notFound, redirect } from 'next/navigation';
import { getPublicDb } from '@/lib/db/public';
import { bookingSlugForHostname } from '@/lib/domain/booking/booking';

export const dynamic = 'force-dynamic';

/**
 * What a business's own booking hostname opens at its root. `proxy.ts` rewrites `/` here carrying the
 * **hostname**, never an organization id; this resolves it to the business's booking address and
 * sends the visitor to its booking page on the same host, where booking works as it does anywhere.
 * A hostname that leads nowhere (not a booking hostname, or a business taking no bookings) is the
 * same 404 as an unknown one.
 */
export default async function HostedBookingPage({ params }: PageProps<'/sites/[hostname]/book'>) {
  const { hostname } = await params;
  const slug = await bookingSlugForHostname(getPublicDb(), decodeURIComponent(hostname)).catch(() => null);
  if (!slug) notFound();
  redirect(`/book/${slug}`);
}
