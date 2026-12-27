'use client';

import { useActionState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createWorkItemAction, type WorkActionState } from '@/features/work/actions';
import { Button, ButtonLink } from '@/components/controls/button';
import { FormActions, FormError, FormField } from '@/components/controls/form';
import { Hint, TextInput } from '@/components/controls/inputs';
import { OptionalSelect, type SelectOption } from '@/components/controls/optional-select';
import { ResourceChecklist } from '@/components/controls/resource-checklist';
import { CustomFieldInputs } from '@/features/custom-fields/inputs';
import type { FieldDefinition } from '@/lib/domain/fields/field-definitions';
import type { WorkItemStatus } from '@/lib/domain/work-items/statuses';
import { withSetupContext } from '@/lib/route/setup-context';
import type { PriceBookItem } from '@/lib/domain/pricing/price-book';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { SelectField } from '@/components/controls/select-field';

const INITIAL: WorkActionState = { error: null };

/** The lead or opportunity a job is created from: it names the job to begin with and fixes its contact. */
export type WorkOrigin = { kind: 'lead' | 'opportunity'; id: string; title: string; contactName: string };

/** Creation is the Work board's primary action; stage and schedule controls live with operations. */
export function CreateWorkItemForm({
  organizationId,
  typeId,
  statuses,
  customers,
  locations,
  resources,
  assets,
  assetsEnabled,
  definitions,
  cancelHref,
  onDirtyChange,
  returnToQuote = false,
  setupStep,
  service,
  delivery,
  origin,
  initialCustomerId,
}: {
  organizationId: string;
  typeId: string;
  statuses: WorkItemStatus[];
  customers: SelectOption[];
  locations: SelectOption[];
  resources: SelectOption[];
  assets: SelectOption[];
  assetsEnabled: boolean;
  definitions: FieldDefinition[];
  cancelHref?: string;
  onDirtyChange?: (dirty: boolean) => void;
  returnToQuote?: boolean;
  setupStep?: string;
  service?: PriceBookItem;
  delivery?: { proposalId: string; position: number; customerId: string; name: string };
  origin?: WorkOrigin;
  initialCustomerId?: string;
}) {
  const [state, formAction, pending] = useActionState(createWorkItemAction, INITIAL);
  const router = useRouter();
  useEffect(() => {
    if (state.success && cancelHref) {
      onDirtyChange?.(false);
      const financials = `/organizations/${organizationId}/work/${state.createdWorkItemId}?tab=financials`;
      router.push(returnToQuote && state.createdWorkItemId ? setupStep ? withSetupContext(financials, setupStep) : financials : cancelHref);
    }
  }, [state.success, state.createdWorkItemId, organizationId, returnToQuote, setupStep, cancelHref, onDirtyChange, router]);

  if (statuses.length === 0) {
    return (
      <Hint>
        Add a stage before recording work.{' '}
        <Link href={`/organizations/${organizationId}/work/configuration?${new URLSearchParams({ type: typeId, tab: 'workflow' })}`}
          className="text-accent-text underline-offset-4 hover:underline">Add a stage</Link>
      </Hint>
    );
  }

  return (
    <form action={formAction} onChange={() => onDirtyChange?.(true)} onReset={event => event.preventDefault()} className="flex flex-col gap-4" aria-label="Create work">
      <input type="hidden" name="organizationId" value={organizationId} />
      {delivery ? <><input type="hidden" name="proposalId" value={delivery.proposalId} /><input type="hidden" name="proposalPosition" value={delivery.position} /></> : service ? <><input type="hidden" name="serviceId" value={service.id} /><label className="flex flex-col gap-1 text-sm">Quantity: {formatMoney(service.unitAmountMinor, service.currency)} / {service.unit}<TextInput name="serviceQuantity" type="number" min={1} max={1000000} step={1} defaultValue="1" required /></label></> : null}
      {origin ? <input type="hidden" name={origin.kind === 'lead' ? 'leadId' : 'opportunityId'} value={origin.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id={`new-work-title-${organizationId}`} label="Job title">
          {(field) => (
            <TextInput
              {...field}
              name="title"
              required
              maxLength={300}
              placeholder="What needs doing"
              defaultValue={origin?.title}
            />
          )}
        </FormField>
        <FormField id={`new-work-status-${organizationId}`} label="Starting stage">
          {(field) => (
            <SelectField {...field} name="statusId" defaultValue={statuses[0].id} options={[...statuses.map((status) => ({ value: status.id, label: status.name }))]} />
          )}
        </FormField>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">
            Customer <span className="text-subtle">(optional)</span>
          </span>
          <>{delivery ? <span>{customers.find(customer => customer.id === delivery.customerId)?.label ?? 'From accepted quote'}</span> : origin ? <span>{origin.contactName}</span> : <OptionalSelect name="customerId" label="Customer" options={customers} value={initialCustomerId} />}</>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">
            Location <span className="text-subtle">(optional)</span>
          </span>
          <OptionalSelect name="locationId" label="Location" options={locations} />
        </label>
        <ResourceChecklist legend="Assigned to (optional)" options={resources} />
        {assetsEnabled ? (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted">
              Asset <span className="text-subtle">(optional)</span>
            </span>
            <OptionalSelect name="assetId" label="Asset" options={assets} />
          </label>
        ) : null}
      </div>
      <CustomFieldInputs definitions={definitions} />
      <FormActions>
        <Button type="submit" disabled={pending}>
          {pending ? 'Creating…' : 'Create work'}
        </Button>
        {cancelHref ? <ButtonLink href={cancelHref} tone="secondary">Cancel</ButtonLink> : null}
      </FormActions>
      <FormError>{state.error}</FormError>
      {state.success ? <p role="status" className="text-sm text-success">Work created.</p> : null}
    </form>
  );
}
