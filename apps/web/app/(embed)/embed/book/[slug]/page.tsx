import { notFound } from 'next/navigation';
import { getDb } from '@/lib/db/server';
import { beginBooking, resolveBookingSlug } from '@/lib/domain/booking/booking';
import { BookingOffer } from '@/features/booking/booking-offer';
import { EmbedResizer } from '@/features/forms/embed-resizer';

export const dynamic = 'force-dynamic';

/**
 * A business's booking page for another site to frame (`/embed.js` with `data-gildops-booking`).
 * The same offer the public booking page draws (`BookingOffer`), without the business's header,
 * which the site around it already has. A booking is confirmed in place: a framed page cannot rely
 * on the visitor's booking session surviving to the confirmation page, because browsers withhold a
 * framed site's cookies. An unknown address and a business taking no bookings are the same 404.
 */
export default async function EmbeddedBookingPage({ params, searchParams }: PageProps<'/embed/book/[slug]'>) {
  const { slug } = await params;
  const { on } = await searchParams;
  const db = await getDb();

  const organizationId = await resolveBookingSlug(db, slug);
  if (!organizationId) notFound();

  await beginBooking(db, { organizationId });
  const { data: organization } = await db.from('organizations').select('name, timezone').eq('id', organizationId).maybeSingle();
  if (!organization) notFound();

  return (
    <>
      <BookingOffer
        db={db}
        organizationId={organizationId}
        organization={organization}
        slug={slug}
        on={typeof on === 'string' ? on : undefined}
        basePath={`/embed/book/${slug}`}
        embedded
      />
      <EmbedResizer publicKey={slug} kind="booking" />
    </>
  );
}
