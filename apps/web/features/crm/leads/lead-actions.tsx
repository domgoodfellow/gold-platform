'use client';

import { useActionState, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { FormError, FormField } from '@/components/controls/form';
import { TextInput } from '@/components/controls/inputs';
import { PhoneInput } from '@/components/controls/phone-input';
import { SelectField } from '@/components/controls/select-field';
import { useDrawerFormSubmit } from '@/components/controls/use-drawer-form-submit';
import { useFormDirty } from '@/components/controls/use-form-dirty';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { GuardedDialog, useGuardedDialogClose, useGuardedDialogDirty } from '@/components/panels/guarded-dialog';
import { searchOpportunityCustomers } from '@/features/crm/opportunities/actions';
import { changeLeadAction, type LeadActionState } from './actions';

const INITIAL: LeadActionState = { error: null, saved: null };
type Person = { name: string | null; email: string | null; phone: string | null };
type Choice = { id: string; name: string };

function useLeadForm() {
  const [state, action, pending] = useActionState(changeLeadAction, INITIAL);
  useEffect(() => { if (state.saved) toast.success(state.saved); }, [state]);
  return { state, action, pending };
}

/** One lead decision with nothing to fill in. */
function Decision({ organizationId, leadId, intent, label, confirm }: { organizationId: string; leadId: string; intent: string; label: string; confirm?: string }) {
  const { state, action, pending } = useLeadForm();
  const id = useId();
  return <form id={id} action={action} className="grid gap-1">
    <input type="hidden" name="organizationId" value={organizationId} /><input type="hidden" name="leadId" value={leadId} /><input type="hidden" name="intent" value={intent} />
    {confirm ? <ConfirmSubmit formId={id} size="default" tone="secondary" label={label} confirmLabel={label} description={confirm} pending={pending} />
      : <Button type="submit" tone="secondary" disabled={pending}>{pending ? 'Saving…' : label}</Button>}
    <FormError>{state.error}</FormError>
  </form>;
}

/** What can be done with a lead that has no contact yet. */
export function LeadDecisions({ organizationId, leadId, isNew, person, mayAddContact }: { organizationId: string; leadId: string; isNew: boolean; person: Person; mayAddContact: boolean }) {
  return <>
    {isNew ? <Decision organizationId={organizationId} leadId={leadId} intent="review" label="Start review" /> : null}
    <Decision organizationId={organizationId} leadId={leadId} intent="disqualify" label="Disqualify" confirm="The lead leaves the waiting list and cannot be reopened. Its answers are kept." />
    <LeadContactDialog organizationId={organizationId} leadId={leadId} person={person} mayAddContact={mayAddContact} />
  </>;
}

/**
 * Gives the lead a contact. What the person wrote is already filled in, and contacts that may be
 * the same person are looked for first, so nobody is retyped or added twice.
 */
function LeadContactDialog({ organizationId, leadId, person, mayAddContact }: { organizationId: string; leadId: string; person: Person; mayAddContact: boolean }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const formId = useId();
  return <>
    <Button type="button" onClick={() => setOpen(true)}>Qualify</Button>
    <GuardedDialog open={open} onOpenChange={setOpen}>
      <StepHeader title="Qualify lead" />
      <DialogBody><LeadContactForm formId={formId} organizationId={organizationId} leadId={leadId} person={person} mayAddContact={mayAddContact} onSaved={() => setOpen(false)} onPendingChange={setPending} /></DialogBody>
      <DialogFooterBar><Button type="submit" form={formId} disabled={pending}>{pending ? 'Saving…' : 'Qualify lead'}</Button><Cancel /></DialogFooterBar>
    </GuardedDialog>
  </>;
}
function Cancel() {
  const close = useGuardedDialogClose();
  return <Button type="button" tone="secondary" onClick={close}>Cancel</Button>;
}

function LeadContactForm({ formId, organizationId, leadId, person, mayAddContact, onSaved, onPendingChange }: { formId: string; organizationId: string; leadId: string; person: Person; mayAddContact: boolean; onSaved: () => void; onPendingChange: (pending: boolean) => void }) {
  const prefix = useId();
  const { state, action, pending } = useLeadForm();
  const { ref, dirty, onChange } = useFormDirty();
  useGuardedDialogDirty(dirty);
  const { onSubmit, errorRef } = useDrawerFormSubmit(action, state, pending, onPendingChange);
  const [mode, setMode] = useState(mayAddContact ? 'new-contact' : 'existing-contact');
  const known = person.email ?? person.phone ?? person.name ?? '';
  const [search, setSearch] = useState(known);
  const [found, setFound] = useState<{ customers: Choice[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState('');
  const [likely, setLikely] = useState(0);
  useEffect(() => { if (state.saved) onSaved(); }, [state.saved, onSaved]);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      searchOpportunityCustomers(organizationId, search)
        .then((value) => { if (!active) return; setFound(value); setFailed(false); if (known && search === known) setLikely(value.total); })
        .catch(() => { if (active) setFailed(true); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [organizationId, search, known]);
  return <form id={formId} ref={ref} onSubmit={onSubmit} onChange={onChange} className="grid gap-4">
    <input type="hidden" name="organizationId" value={organizationId} /><input type="hidden" name="leadId" value={leadId} /><input type="hidden" name="intent" value={mode} />
    {mayAddContact ? <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="sr-only">Contact</legend>
      <label className="flex items-center gap-2"><input type="radio" name="mode" checked={mode === 'new-contact'} onChange={() => setMode('new-contact')} />New contact</label>
      <label className="flex items-center gap-2"><input type="radio" name="mode" checked={mode === 'existing-contact'} onChange={() => setMode('existing-contact')} />Existing contact</label>
    </fieldset> : null}
    {mode === 'new-contact' ? <>
      {likely > 0 ? <p role="status" className="text-sm text-warning">{likely === 1 ? '1 contact already matches' : `${likely} contacts already match`} {known}. Check Existing contact first.</p> : null}
      <FormField id={`${prefix}-name`} label="Name">{(props) => <TextInput {...props} name="name" required maxLength={200} defaultValue={person.name ?? ''} />}</FormField>
      <FormField id={`${prefix}-email`} label="Email" optional>{(props) => <TextInput {...props} name="email" type="email" defaultValue={person.email ?? ''} />}</FormField>
      <FormField id={`${prefix}-phone`} label="Phone" optional>{(props) => <PhoneInput {...props} name="phone" type="tel" defaultValue={person.phone ?? ''} />}</FormField>
    </> : <>
      <FormField id={`${prefix}-search`} label="Find contact" hint="Search by name, email or phone.">{(props) => <TextInput {...props} type="search" value={search} onChange={(event) => { setSearch(event.target.value); setChosen(''); }} />}</FormField>
      <FormField id={`${prefix}-contact`} label="Contact">{(props) => <SelectField {...props} name="contactId" required value={chosen} onValueChange={setChosen} options={[{ value: '', label: 'Choose a contact' }, ...(found?.customers ?? []).map((entry) => ({ value: entry.id, label: entry.name }))]} />}</FormField>
      <p role="status" className="text-xs text-muted">{failed ? 'Contacts could not be loaded. Try searching again.' : !found ? 'Searching…' : `${found.total} contacts found.`}</p>
    </>}
    <div ref={errorRef} tabIndex={-1} className="outline-none"><FormError>{state.error}</FormError></div>
  </form>;
}
