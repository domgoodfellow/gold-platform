'use client';

import { useActionState, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ErrorText, Hint, TextInput } from '@/components/controls/inputs';
import {
  provisionTwilioAction,
  setResourceStatusAction,
  saveAsTemplateAction,
} from '@/app/organizations/[organizationId]/administration/organizations/[targetOrganizationId]/actions';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/controls/confirm-submit';
import { FieldLabel, TextArea } from '@/components/controls/inputs';
import { SuggestionField } from '@/components/controls/select-field';
import { INDUSTRY_SUGGESTIONS } from '@/lib/domain/tenancy/industries';
import {
  PROVISION_TWILIO_INITIAL,
  SAVE_TEMPLATE_INITIAL,
  SET_RESOURCE_STATUS_INITIAL,
} from '@/app/organizations/[organizationId]/administration/organizations/[targetOrganizationId]/action-states';
import { SelectField } from '@/components/controls/select-field';

export function ProvisionTwilioForm({ organizationId, providerAccountId, label = 'Provision Twilio subaccount', ariaLabel }: {
  organizationId: string; providerAccountId?: string;
  /** A shorter label where the row already names the organization; `ariaLabel` then names it. */
  label?: string; ariaLabel?: string;
}) {
  const [state, action, pending] = useActionState(async (previous: typeof PROVISION_TWILIO_INITIAL, data: FormData) => {
    const result = await provisionTwilioAction(previous, data);
    if (result.provisioned && !result.error) toast.success('Calling account provisioned.');
    return result;
  }, PROVISION_TWILIO_INITIAL);
  return <form action={action} className="flex flex-col gap-2"><input type="hidden" name="organizationId" value={organizationId} />{providerAccountId ? <input type="hidden" name="providerAccountId" value={providerAccountId} /> : null}<ErrorText role="alert">{state.error}</ErrorText><Button type="submit" size="small" className="w-fit" disabled={pending} aria-label={ariaLabel}>{pending ? 'Provisioning…' : label}</Button></form>;
}

/** A resource's own record, set by hand. Local only: nothing at the carrier changes. */
export function ResourceStatusSelect({ organizationId, resourceId, status }: { organizationId: string; resourceId: string; status: string }) {
  const [state, action] = useActionState(setResourceStatusAction, SET_RESOURCE_STATUS_INITIAL);
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="resourceId" value={resourceId} />
      <SelectField
        name="status"
        size="small"
        aria-label="Recorded status"
        defaultValue={status}
        submitOnChange
        options={[{ value: 'active', label: 'Active' }, { value: 'pending', label: 'Pending' }, { value: 'failed', label: 'Failed' }, { value: 'disabled', label: 'Disabled' }]}
      />
      <ErrorText>{state.error}</ErrorText>
    </form>
  );
}


/**
 * Save this business's setup as a starting template. It is saved unpublished: owners never see it
 * until it is published from Starting templates. Its customers, jobs and money are never part of it.
 */
export function SaveTemplateDialog({ organizationId, businessName, industry }: { organizationId: string; businessName: string; industry: string | null }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(async (previous: typeof SAVE_TEMPLATE_INITIAL, data: FormData) => {
    const result = await saveAsTemplateAction(previous, data);
    if (!result.error) {
      toast.success(`${result.saved} saved. Publish it from Starting templates to offer it to new businesses.`);
      setOpen(false);
    }
    return result;
  }, SAVE_TEMPLATE_INITIAL);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" tone="secondary" size="small">Save as template</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Save {businessName} as a template</DialogTitle>
        </DialogHeader>
        <form action={action} className="flex flex-col gap-3">
          <input type="hidden" name="organizationId" value={organizationId} />
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="template-name">Name</FieldLabel>
            <TextInput id="template-name" name="name" required maxLength={120} defaultValue={businessName} />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="template-category">Category</FieldLabel>
            <SuggestionField id="template-category" name="category" required maxLength={60} suggestions={INDUSTRY_SUGGESTIONS} defaultValue={industry ?? ''} />
            <Hint>A new owner who gives this industry has it chosen for them.</Hint>
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor="template-description">Description</FieldLabel>
            <TextArea id="template-description" name="description" required maxLength={300} rows={3} />
            <Hint>Owners read this when choosing a starting point.</Hint>
          </div>
          <ErrorText role="alert">{state.error}</ErrorText>
          <DialogFooter>
            <Button type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save template'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
