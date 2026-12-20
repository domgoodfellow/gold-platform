import type { ReactNode } from 'react';
import { EmptyState } from '@/components/surfaces/section';
import { Hint } from '@/components/controls/inputs';
import type { Db } from '@/lib/db/types';
import { bookableSlots, listBookableTypes, type Slot } from '@/lib/domain/booking/booking';
import { BrandStyle } from '@/features/branding/brand-style';
import { Card } from '@/components/surfaces/card';
import { getBrand, logoUrl } from '@/lib/domain/branding/brand';
import { publicProfile, type PublicProfile } from '@/lib/domain/tenancy/profile';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { todayInZone } from '@/lib/domain/scheduling/window';
import {
  addCalendarDays,
  describeBookingPolicyReason,
  getEffectiveBookingPolicy,
  offerableDates,
  type BookingPolicy,
} from '@/lib/domain/booking/policy';
import { ButtonLink } from '@/components/controls/button';
import { cx } from '@/components/class-names';
import { bookingIntake } from '@/lib/domain/booking/intake';
import { BookingForm } from '@/features/booking/booking-form';

/**
 * One business's booking offer for one day: each bookable type with its free times and the form
 * that takes one. The public booking page (`/book/{slug}`) and the booking embed
 * (`/embed/book/{slug}`) both draw this, so a visitor is offered the same times wherever they book.
 * Slots come from the same calculation the operator's schedule uses and the price is the
 * catalogue's own row; this carries no availability or pricing logic of its own.
 *
 * The caller has already bound the visitor (`beginBooking`). `basePath` is where the day links go;
 * `header` draws the business's own header (the full page has one, an embed does not); `embedded`
 * confirms a booking in place instead of opening the confirmation page, which an embedded frame
 * cannot reach (`BookingForm`).
 */
export async function BookingOffer({ db, organizationId, organization, slug, on, basePath, embedded = false, header }: {
  db: Db;
  organizationId: string;
  organization: { name: string; timezone: string };
  slug: string;
  on: string | undefined;
  basePath: string;
  embedded?: boolean;
  header?: (profile: PublicProfile, logoSrc: string | null) => ReactNode;
}) {
  const requested = typeof on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : null;
  const [types, profile, brand] = await Promise.all([
    listBookableTypes(db, { organizationId }),
    publicProfile(db, { organizationId, fallbackName: organization.name }),
    getBrand(db, { organizationId }),
  ]);

  const date = requested ?? todayInZone(organization.timezone);

  const now = new Date();
  const slotsByType = new Map<string, Slot[]>();
  const policyByType = new Map<string, BookingPolicy>();
  const intakeByType = new Map<string, Awaited<ReturnType<typeof bookingIntake>>>();
  for (const type of types) {
    intakeByType.set(type.id, await bookingIntake(db, { typeId: type.id }));
    const policy = await getEffectiveBookingPolicy(db, { organizationId, typeId: type.id });
    if (policy) policyByType.set(type.id, policy);
    slotsByType.set(
      type.id,
      await bookableSlots(db, { organizationId, type, date, timeZone: organization.timezone, now, policy: policy ?? undefined }),
    );
  }

  // The earliest and latest days any of this business's offers could be booked, for the day links.
  // Advisory navigation only: the server decides what is bookable.
  const ranges = [...policyByType.values()].map((policy) => offerableDates({ now, policy, timeZone: organization.timezone }));
  const first = ranges.map((range) => range.first).sort()[0] ?? date;
  const last = ranges.map((range) => range.last).sort().at(-1) ?? date;
  const previous = addCalendarDays(date, -1);
  const next = addCalendarDays(date, 1);

  // Why a day is empty when policy, not the diary, is the reason. Never mentions resources.
  const emptyDayCopy = (policy: BookingPolicy | undefined): string => {
    if (policy) {
      const range = offerableDates({ now, policy, timeZone: organization.timezone });
      if (date > range.last) return describeBookingPolicyReason('outside_booking_horizon', policy);
      if (date < range.first) {
        return describeBookingPolicyReason(
          !policy.allowSameDay && date === todayInZone(organization.timezone, now) ? 'same_day_booking_not_allowed' : 'minimum_notice_not_met',
          policy,
        );
      }
    }
    return 'Nothing free on this day.';
  };

  const day = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'full',
    timeZone: organization.timezone,
  }).format(new Date(`${date}T12:00:00Z`));

  return (
    <main data-brand className={embedded ? 'w-full p-1' : 'mx-auto w-full max-w-xl p-6 sm:p-8'}>
      <BrandStyle brand={brand} />
      {header?.(profile, brand.logoPath ? logoUrl(db, brand.logoPath) : null)}

      {types.length === 0 ? (
        <EmptyState className={cx(header && 'mt-8')}>Nothing is available to book here.</EmptyState>
      ) : (
        <div className={cx('flex flex-col gap-8', header && 'mt-8')}>
          <nav aria-label="Choose a day" className="flex items-center justify-between gap-2">
            {date > first ? (
              <ButtonLink tone="secondary" size="small" href={`${basePath}?on=${previous}`}>Previous day</ButtonLink>
            ) : <span aria-hidden />}
            <Hint>{day}</Hint>
            {date < last ? (
              <ButtonLink tone="secondary" size="small" href={`${basePath}?on=${next}`}>Next day</ButtonLink>
            ) : <span aria-hidden />}
          </nav>
          {types.map((type) => {
            const slots = slotsByType.get(type.id) ?? [];

            return (
              <Card key={type.id} as="section">
                <h2 className="font-medium">{type.name}</h2>
                <Hint>
                  {type.durationMinutes} minutes
                  {type.price
                    ? ` · ${formatMoney(type.price.amountMinor, type.price.currency)}`
                    : ''}
                </Hint>

                {slots.length === 0 ? (
                  <EmptyState weight="subtle" className="mt-3">{emptyDayCopy(policyByType.get(type.id))}</EmptyState>
                ) : (
                  <BookingForm
                    slug={slug}
                    embedded={embedded}
                    typeName={type.name}
                    organizationId={organizationId}
                    typeId={type.id}
                    slots={slots}
                    timeZone={organization.timezone}
                    intake={intakeByType.get(type.id) ?? null}
                  />
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* The advisory-availability rule, said out loud rather than implied — showing these as reservations would be a promise the platform doesn't keep. */}
      <Hint weight="subtle" className={cx('text-xs', embedded ? 'mt-6' : 'mt-10')}>
        Times shown are in {organization.timezone} and are not held until you book.
      </Hint>
    </main>
  );
}
