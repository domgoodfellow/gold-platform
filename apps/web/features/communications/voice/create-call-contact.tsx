'use client';

import { useCallback, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ErrorText } from '@/components/controls/inputs';
import { GuardedDialog } from '@/components/panels/guarded-dialog';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import type { FieldDefinition } from '@/lib/domain/fields/field-definitions';
import type { CreateCustomerState } from '@/features/crm/customers/contact-actions';
import { CreateContactForm } from '@/features/crm/customers/create-contact-form';
import { callContactMatches, linkCallContact, type LinkableContact } from './actions';
import { callListContactFields } from './call-list-actions';

type Step = { kind: 'matches'; contacts: LinkableContact[]; definitions: FieldDefinition[] } | { kind: 'create'; definitions: FieldDefinition[] };

/**
 * Create and link: a contact made from a call nobody has identified. Contacts already holding the
 * call's number are offered first, so a member chooses between linking one of them and creating
 * another; nothing is merged because a number matches. The form is CRM's own, started with the
 * call's number. Saving creates the contact and links the call in one transaction, carrying its
 * open callbacks with their time, owner, reason and attempts, or does neither.
 *
 * Offered only to a member who may create contacts, view them and place calls; without all three
 * the call record offers what the member may do instead.
 */
export function CreateCallContact({ organizationId, callId, number, onLinked }: {
  organizationId: string;
  callId: string;
  /** The number the call can be returned on, to start the Phone field with. */
  number: string | null;
  onLinked?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoading] = useTransition();
  const [linking, startLinking] = useTransition();

  const start = () => startLoading(async () => {
    setError(null);
    try {
      const [fields, matches] = await Promise.all([callListContactFields(organizationId), callContactMatches(organizationId, callId)]);
      if (fields.error || matches.error) { setError(fields.error ?? matches.error); return; }
      setStep(matches.contacts.length ? { kind: 'matches', contacts: matches.contacts, definitions: fields.definitions } : { kind: 'create', definitions: fields.definitions });
      setOpen(true);
    } catch {
      setError('Contact options could not be loaded. Try again.');
    }
  });
  const done = useCallback(() => {
    setOpen(false);
    router.refresh();
    onLinked?.();
  }, [router, onLinked]);
  const onCreated = useCallback((created: CreateCustomerState) => {
    toast.success(`Created ${created.name || 'the contact'} and linked this call.`);
    done();
  }, [done]);
  const link = (contact: LinkableContact) => startLinking(async () => {
    setError(null);
    const result = await linkCallContact(organizationId, callId, contact.id).catch(() => ({ error: 'The call could not be linked.' }));
    if (result.error) { setError(result.error); return; }
    toast.success(`Call linked to ${contact.name}.`);
    done();
  });

  return (
    <div className="flex flex-col gap-1">
      <Button type="button" tone="secondary" size="small" className="self-start" disabled={loading} onClick={start}>
        <UserPlus aria-hidden /> {loading ? 'Opening…' : 'Create and link'}
      </Button>
      {error && !open ? <ErrorText role="alert">{error}</ErrorText> : null}
      <GuardedDialog open={open} onOpenChange={setOpen} discardDescription="No contact has been created.">
        {step?.kind === 'matches' ? <>
          <StepHeader title="Create and link contact" />
          <DialogBody>
            <div className="flex flex-col gap-3">
              <p className="text-sm">{step.contacts.length > 1 ? 'Several contacts already use this number.' : 'A contact already uses this number.'}</p>
              <ul aria-label="Contacts with this number" className="divide-y divide-border">
                {step.contacts.map((contact) => (
                  <li key={contact.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{contact.name}</span>
                      <span className="block truncate text-xs text-muted tabular-nums">{contact.phone ? formatPhoneForDisplay(contact.phone) : contact.email ?? ''}</span>
                    </span>
                    <Button type="button" tone="secondary" size="small" disabled={linking} onClick={() => link(contact)}>Link</Button>
                  </li>
                ))}
              </ul>
              {error ? <ErrorText role="alert">{error}</ErrorText> : null}
            </div>
          </DialogBody>
          <DialogFooterBar>
            <Button type="button" disabled={linking} onClick={() => setStep({ kind: 'create', definitions: step.definitions })}>Create a new contact</Button>
            <Button type="button" tone="text" className="sm:mr-auto" onClick={() => setOpen(false)}>Cancel</Button>
          </DialogFooterBar>
        </> : step?.kind === 'create' ? (
          <CreateContactForm organizationId={organizationId} definitions={step.definitions} onCreated={onCreated} phone={number ?? ''} linkCallId={callId} />
        ) : null}
      </GuardedDialog>
    </div>
  );
}
