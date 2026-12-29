'use client';

import { PhoneInput } from '@/components/controls/phone-input';
import { useActionState, useId, useMemo, useState, useSyncExternalStore } from 'react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/controls/button';
import { FormError, FormField } from '@/components/controls/form';
import { Hint, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { Dialog, DialogClose, DialogContent, DialogTrigger } from '@/components/ui/dialog';
import { TimeZoneField } from '@/features/locale/locale-fields';
import { listCountries } from '@/lib/domain/tenancy/regional-defaults';
import { Card } from '@/components/surfaces/card';
import { SectionHeading } from '@/components/surfaces/section';
import { changeEmailAction, requestEmailCodeAction, updateProfileAction } from '@/features/account/actions';
import type { AccountProfile } from '@/lib/domain/identity/profile';
import { ACCOUNT_FORM_INITIAL } from './account-form-state';

const names = [
  { name: 'given_name', label: 'Given name', autoComplete: 'given-name', maxLength: 100 },
  { name: 'family_name', label: 'Family name', autoComplete: 'family-name', maxLength: 100 },
  { name: 'preferred_name', label: 'Preferred name', autoComplete: 'nickname', maxLength: 100 },
] as const;
const contacts = [
  { name: 'phone_e164', label: 'Phone number', autoComplete: 'tel', maxLength: 16 },
  { name: 'address_line_1', label: 'Address line 1', autoComplete: 'address-line1', maxLength: 200 },
  { name: 'address_line_2', label: 'Address line 2', autoComplete: 'address-line2', maxLength: 200 },
  { name: 'city', label: 'City', autoComplete: 'address-level2', maxLength: 100 },
  { name: 'administrative_area', label: 'Province / State / Region', autoComplete: 'address-level1', maxLength: 100 },
  { name: 'postal_code', label: 'Postal code', autoComplete: 'postal-code', maxLength: 32 },
] as const;
const panel = 'min-w-0 p-5 sm:p-6 shadow-none';
const grid = 'grid min-w-0 gap-4 sm:grid-cols-2';

const subscribeNever = () => () => {};
const LANGUAGES = ['en', 'fr', 'es', 'pt', 'de', 'it', 'nl', 'pl', 'uk', 'ru', 'tr', 'ar', 'fa', 'hi', 'pa', 'ur', 'zh', 'ja', 'ko', 'vi', 'tl'];
function languageOptions() {
  const names = new Intl.DisplayNames(['en'], { type: 'language' });
  return LANGUAGES.map((code) => ({ value: code, label: names.of(code) ?? code }));
}
/** The choices, always holding what is saved even where the list does not, and `none` where nothing is a choice. */
function withSaved(options: { value: string; label: string }[], saved: string | null, none?: string) {
  return [...(none ? [{ value: '', label: none }] : []), ...(saved && !options.some((option) => option.value === saved) ? [{ value: saved, label: saved }] : []), ...options];
}

export function PersonalProfileForm({ profile }: { profile: AccountProfile }) {
  const [state, action, pending] = useActionState(updateProfileAction, ACCOUNT_FORM_INITIAL);
  // Names come from the browser's own lists, which can differ from the server's: the first render shows only what is saved.
  const mounted = useSyncExternalStore(subscribeNever, () => true, () => false);
  const countries = useMemo(() => mounted ? listCountries().map(({ code, name }) => ({ value: code, label: name })) : [], [mounted]);
  const languages = useMemo(() => mounted ? languageOptions() : [], [mounted]);
  const displayName = profile.preferred_name || [profile.given_name, profile.family_name].filter(Boolean).join(' ');
  const initials = (profile.preferred_name || [profile.given_name, profile.family_name].filter(Boolean).join(' '))
    .trim().split(/\s+/).filter(Boolean).map((part) => Array.from(part)[0]).slice(0, 2).join('').toUpperCase() || '?';
  return (
    <form action={action} aria-label="Personal profile" className="flex flex-col gap-6" aria-busy={pending}>
      <Card as="section" aria-labelledby="personal-profile-heading" className={panel}>
        <SectionHeading id="personal-profile-heading">Personal profile</SectionHeading>
        <div className="mt-6 grid min-w-0 gap-6 md:grid-cols-[9rem_minmax(0,1fr)]">
          <div className="flex items-center gap-4 md:flex-col md:items-start">
            <Avatar className="size-20" role="img" aria-label={displayName ? `Profile photo for ${displayName}` : 'Profile photo'}>
              {profile.avatar ? <AvatarImage src={profile.avatar} alt="" /> : null}
              <AvatarFallback className="text-xl">{initials}</AvatarFallback>
            </Avatar>
            <Hint className="max-w-48 text-xs">Your photo, when available, comes from the service you sign in with.</Hint>
          </div>
          <div className={grid}>
            {names.map(({ name, label, autoComplete, maxLength }) => (
              <FormField key={name} id={name} label={label} className={name === 'preferred_name' ? 'sm:col-span-2' : undefined}>
                {(field) => <TextInput {...field} name={name} defaultValue={profile[name]} maxLength={maxLength} autoComplete={autoComplete} />}
              </FormField>
            ))}
            <Hint className="sm:col-span-2">Your preferred name is used across GildOps. A business can set an optional name override.</Hint>
          </div>
        </div>
      </Card>
      <Card as="section" aria-labelledby="contact-heading" className={panel}>
        <SectionHeading id="contact-heading">Contact information</SectionHeading>
        <div className={`mt-6 ${grid}`}>
          {contacts.map(({ name, label, autoComplete, maxLength }) => (
            <FormField key={name} id={name} label={label}
              hint={name === 'phone_e164' ? 'Domestic numbers use Canada (+1). Include + and a country code for other countries.' : undefined}>
              {(field) => name === 'phone_e164' ? <PhoneInput {...field} name={name} defaultValue={profile[name] ?? ''} maxLength={maxLength} autoComplete={autoComplete} /> : <TextInput {...field} name={name} defaultValue={profile[name] ?? ''} maxLength={maxLength} autoComplete={autoComplete} />}
            </FormField>
          ))}
          <FormField id="country_code" label="Country">
            {(field) => <SelectField {...field} name="country_code" defaultValue={profile.country_code ?? ''} options={withSaved(countries, profile.country_code, 'Not set')} />}
          </FormField>
        </div>
        <Hint className="mt-3">Optional, and private to your account.</Hint>
      </Card>
      <Card as="section" aria-labelledby="regional-heading" className={panel}>
        <SectionHeading id="regional-heading">Regional preferences</SectionHeading>
        <div className={`mt-6 ${grid}`}>
          <FormField id="locale" label="Language">
            {(field) => <SelectField {...field} name="locale" defaultValue={profile.locale} options={withSaved(languages, profile.locale)} />}
          </FormField>
          <TimeZoneField defaultValue={profile.timezone} />
        </div>
      </Card>
      <div className="flex flex-col gap-3 sm:items-end">
        <FormError>{state.error}</FormError>
        {state.message ? <Hint role="status">{state.message}</Hint> : null}
        <Button type="submit" disabled={pending} className="w-full sm:w-auto">{pending ? 'Saving\u2026' : 'Save profile'}</Button>
      </div>
    </form>
  );
}

/** The sign-in address, and the one way to change it: a code to the current address first, then the new one. */
export function EmailAddressCard({ email, pendingEmail }: { email: string; pendingEmail: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <Card as="section" aria-labelledby="sign-in-email-heading" className={panel}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <SectionHeading id="sign-in-email-heading">Sign-in email</SectionHeading>
          <p className="mt-1 break-all text-sm">{email}</p>
          {pendingEmail ? <Hint role="status" className="mt-1 break-all">Waiting for you to confirm {pendingEmail}</Hint> : null}
        </div>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild><Button type="button" tone="secondary" aria-label="Change sign-in email">Change</Button></DialogTrigger>
          <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0">
            {/* Mounted with the dialog, so reopening it starts again. */}
            <ChangeEmailSteps email={email} />
          </DialogContent>
        </Dialog>
      </div>
    </Card>
  );
}

const EMAIL_STEPS = ['Confirm it’s you', 'New address'];

function ChangeEmailSteps({ email }: { email: string }) {
  const formId = useId();
  const [state, action, pending] = useActionState(changeEmailAction, ACCOUNT_FORM_INITIAL);
  const [codeState, codeAction, sending] = useActionState(requestEmailCodeAction, ACCOUNT_FORM_INITIAL);
  const sent = Boolean(codeState.message);
  if (state.message) {
    return <>
      <StepHeader title="Check both inboxes" />
      <DialogBody><p role="status" className="text-sm">{state.message}</p></DialogBody>
      <DialogFooterBar><DialogClose asChild><Button type="button">Done</Button></DialogClose></DialogFooterBar>
    </>;
  }
  return <>
    <StepHeader title="Change sign-in email" steps={EMAIL_STEPS} current={sent ? 1 : 0} />
    <DialogBody>
      {sent ? (
        <form id={formId} action={action} aria-label="Change email address" className="flex flex-col gap-4">
          <FormField id="emailCode" label="Code from your current email" hint={`Sent to ${email}.`}>
            {(field) => <TextInput {...field} name="code" required autoFocus autoComplete="one-time-code" inputMode="numeric" />}
          </FormField>
          <FormField id="newEmail" label="New email address">
            {(field) => <TextInput {...field} name="email" type="email" required autoComplete="email" />}
          </FormField>
          <FormError>{state.error}</FormError>
        </form>
      ) : (
        <form id={formId} action={codeAction} aria-label="Send a code to your current email">
          <p className="text-sm">We’ll send a code to <span className="break-all font-medium">{email}</span>.</p>
        </form>
      )}
      <FormError className="mt-3">{codeState.error}</FormError>
    </DialogBody>
    <DialogFooterBar>
      <Button type="submit" form={formId} loading={sent ? pending : sending}>{sent ? 'Change email' : 'Send code'}</Button>
      <DialogClose asChild><Button type="button" tone="secondary">Cancel</Button></DialogClose>
    </DialogFooterBar>
  </>;
}
