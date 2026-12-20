'use client';

import { useActionState } from 'react';
import {
  updatePublicBookingAddressAction,
  type SettingsActionState,
} from '@/features/settings/organization-actions';
import { Button, ButtonLink } from '@/components/controls/button';
import { FormField } from '@/components/controls/form';
import { ErrorText, Hint, TextInput } from '@/components/controls/inputs';
import { CopyField } from '@/components/controls/copy-field';
import { bookingEmbedSnippet } from '@/lib/domain/booking/embed';

const INITIAL: SettingsActionState = { error: null };

/**
 * The booking address, and every way to reach the booking page once it is live: the page itself, a
 * connected booking domain (Connect domain → Booking page), and the embed code for a website the
 * business keeps elsewhere.
 */
export function PublicBookingAddressForm({
  organizationId,
  slug,
  hasBookableType,
  origin,
  bookingHostname = null,
}: {
  organizationId: string;
  slug: string | null;
  hasBookableType: boolean;
  /** This deployment's origin, which the embed code loads from. */
  origin: string;
  /** A verified domain connected to the booking page, when there is one. */
  bookingHostname?: string | null;
}) {
  const [state, formAction, pending] = useActionState(updatePublicBookingAddressAction, INITIAL);

  return (
    <div className="mt-4 flex flex-col gap-3">
      <form action={formAction} className="flex flex-col gap-3">
        <input type="hidden" name="organizationId" value={organizationId} />
        <FormField
          id="public-booking-address"
          label="Public booking address"
          optional
          hint="Customers book at /book/<address>. Leave it empty to disable the public address. Changing it breaks links already shared."
        >
          {(field) => (
            <TextInput
              {...field}
              name="slug"
              type="text"
              maxLength={63}
              pattern="[a-z0-9][a-z0-9-]{1,62}"
              defaultValue={slug ?? ''}
              placeholder="gildops"
            />
          )}
        </FormField>
        <Button type="submit" disabled={pending} className="w-fit">
          {pending ? 'Saving…' : 'Save address'}
        </Button>
        <ErrorText role="alert">{state.error}</ErrorText>
      </form>

      {slug && hasBookableType ? (
        <div className="flex flex-col gap-4">
          <ButtonLink href={`/book/${slug}`} target="_blank" size="small" className="w-fit">
            Preview /book/{slug}
          </ButtonLink>
          {bookingHostname ? (
            <FormField id="booking-domain-link" label="Booking link on your domain">
              {(field) => <CopyField id={field.id} aria-describedby={field['aria-describedby']} label="Booking link on your domain" value={`https://${bookingHostname}`} size="small" />}
            </FormField>
          ) : null}
          <FormField id="booking-embed-code" label="Booking embed code" hint="Paste it into another website where booking should appear.">
            {(field) => (
              <CopyField id={field.id} aria-describedby={field['aria-describedby']} label="Booking embed code" value={bookingEmbedSnippet(origin, slug)} mono size="small" copiedMessage="Embed code copied" />
            )}
          </FormField>
        </div>
      ) : (
        <Hint className="text-xs">
          {slug
            ? 'Not reachable yet — publish at least one bookable kind of work first.'
            : 'No public booking address yet.'}
        </Hint>
      )}
    </div>
  );
}
