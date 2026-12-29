'use client';

import { useActionState, useId, useState } from 'react';
import { toast } from 'sonner';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { Alert } from '@/components/ui/alert';
import { Dialog, DialogClose, DialogContent, DialogTrigger } from '@/components/ui/dialog';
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
  return (
    <div className="mt-4 flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 break-all text-sm">{slug ? `/book/${slug}` : 'No public booking address yet.'}</p>
        <BookingAddressDialog organizationId={organizationId} slug={slug} />
      </div>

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
        slug ? <Hint className="text-xs">Not reachable yet — publish at least one bookable kind of work first.</Hint> : null
      )}
    </div>
  );
}

/** The address behind its own step, since changing one that is in use breaks every link already shared. */
function BookingAddressDialog({ organizationId, slug }: { organizationId: string; slug: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button type="button" tone="secondary" aria-label={slug ? 'Change booking address' : undefined}>{slug ? 'Change' : 'Add address'}</Button></DialogTrigger>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0"><BookingAddressForm organizationId={organizationId} slug={slug} onSaved={() => setOpen(false)} /></DialogContent>
    </Dialog>
  );
}

function BookingAddressForm({ organizationId, slug, onSaved }: { organizationId: string; slug: string | null; onSaved: () => void }) {
  const formId = useId();
  const [value, setValue] = useState(slug ?? '');
  const [state, formAction, pending] = useActionState(async (previous: SettingsActionState, data: FormData) => {
    const result = await updatePublicBookingAddressAction(previous, data);
    if (!result.error) { toast.success('Booking address saved'); onSaved(); }
    return result;
  }, INITIAL);
  const changed = value.trim() !== (slug ?? '');
  return <>
    <StepHeader title={slug ? 'Change booking address' : 'Add booking address'} />
    <DialogBody>
      <form id={formId} action={formAction} className="flex flex-col gap-4">
        <input type="hidden" name="organizationId" value={organizationId} />
        <FormField id="public-booking-address" label="Public booking address" optional={Boolean(slug)} hint={slug ? 'Customers book at /book/<address>. Leave it empty to turn the page off.' : 'Customers book at /book/<address>.'}>
          {(field) => (
            <TextInput {...field} name="slug" type="text" maxLength={63} required={!slug} pattern="[a-z0-9][a-z0-9-]{1,62}" value={value} onChange={(event) => setValue(event.target.value)} />
          )}
        </FormField>
        {slug ? <Alert className="block">Links, embeds and QR codes that use /book/{slug} stop working as soon as you save.</Alert> : null}
        <ErrorText role="alert">{state.error}</ErrorText>
      </form>
    </DialogBody>
    <DialogFooterBar>
      <Button type="submit" form={formId} loading={pending} disabled={!changed}>{slug ? 'Change address' : 'Add address'}</Button>
      <DialogClose asChild><Button type="button" tone="secondary">Cancel</Button></DialogClose>
    </DialogFooterBar>
  </>;
}
