import { notFound } from 'next/navigation';
import { getDb } from '@/lib/db/server';
import { beginBooking, resolveBookingSlug } from '@/lib/domain/booking/booking';
import { PublicHeader } from '@/features/public-profile/public-header';
import { BookingOffer } from '@/features/booking/booking-offer';

export const dynamic = 'force-dynamic';

/**
 * The first surface in this application that isn't the admin one. What is offered is
 * `BookingOffer`, which the booking embed draws too. No shell, no areas — a customer's
 * goal is booking with least friction, not "what do I do next". The slug is resolved to an
 * id by a function that answers only for a business with something published; the id it returns,
 * never the URL, is what the binding is made against.
 */
export default async function BookingPage({
  params,
  searchParams,
}: PageProps<'/book/[slug]'>) {
  const { slug } = await params;
  const { on } = await searchParams;
  const db = await getDb();

  // Absent rather than forbidden — no such business, and a business that publishes nothing, are the same fact from out here.
  const organizationId = await resolveBookingSlug(db, slug);
  if (!organizationId) {
    notFound();
  }

  // Anonymous sign-in and the binding — every policy on this surface keys on `app.current_external_tenant()`.
  await beginBooking(db, { organizationId });

  const { data: organization } = await db
    .from('organizations')
    .select('name, timezone, currency')
    .eq('id', organizationId)
    .maybeSingle();

  if (!organization) {
    notFound();
  }

  return (
    <BookingOffer
      db={db}
      organizationId={organizationId}
      organization={organization}
      slug={slug}
      on={typeof on === 'string' ? on : undefined}
      basePath={`/book/${slug}`}
      header={(profile, logoSrc) => <PublicHeader profile={profile} logoUrl={logoSrc} />}
    />
  );
}
