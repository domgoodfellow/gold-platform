'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Checkbox } from '@gold/ui/components/checkbox';
import { Button } from '@/components/controls/button';
import { ConfirmSubmit, Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/controls/confirm-submit';
import { ErrorText, FieldLabel, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { DataTable } from '@/components/display/table';
import {
  configureNumberAction,
  purchaseNumberAction,
  registerNumberAction,
  releaseNumberAction,
  searchNumbersAction,
} from '@/app/organizations/[organizationId]/administration/organizations/[targetOrganizationId]/actions';
import {
  NUMBER_COMMAND_INITIAL,
  NUMBER_SEARCH_INITIAL,
  type NumberCommandState,
} from '@/app/organizations/[organizationId]/administration/organizations/[targetOrganizationId]/action-states';

function useNumberCommand(action: (state: NumberCommandState, form: FormData) => Promise<NumberCommandState>) {
  const router = useRouter();
  const [state, run, pending] = useActionState<NumberCommandState, FormData>(action, NUMBER_COMMAND_INITIAL);
  useEffect(() => {
    if (state.done) {
      toast.success(state.done);
      router.refresh();
    }
  }, [state, router]);
  return { state, run, pending };
}

/** What can be done with one number, given what the carrier and GildOps each hold. */
export function NumberRowActions({
  organizationId,
  numberSid,
  e164,
  finding,
  assignments,
}: {
  organizationId: string;
  numberSid: string;
  e164: string;
  finding: 'ready' | 'callbacks_wrong' | 'unregistered' | 'missing_at_carrier' | 'released';
  assignments: number;
}) {
  const register = useNumberCommand(registerNumberAction);
  const configure = useNumberCommand(configureNumberAction);
  const release = useNumberCommand(releaseNumberAction);
  const releaseFormId = `release-number-${useId().replace(/:/g, '')}`;
  const hidden = (
    <>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="numberSid" value={numberSid} />
    </>
  );
  if (finding === 'released') return null;

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex flex-wrap justify-end gap-2">
        {finding === 'unregistered' ? (
          <form action={register.run}>
            {hidden}
            <Button type="submit" size="small" disabled={register.pending}>{register.pending ? 'Registering…' : 'Register'}</Button>
          </form>
        ) : null}
        {finding === 'callbacks_wrong' ? (
          <form action={configure.run}>
            {hidden}
            <Button type="submit" size="small" disabled={configure.pending}>{configure.pending ? 'Setting…' : 'Set callbacks'}</Button>
          </form>
        ) : null}
        <form id={releaseFormId} action={release.run}>{hidden}</form>
        <ConfirmSubmit
          formId={releaseFormId}
          label={finding === 'missing_at_carrier' ? 'Retire' : 'Release'}
          confirmLabel={finding === 'missing_at_carrier' ? 'Retire number' : 'Release number permanently'}
          description={
            finding === 'missing_at_carrier'
              ? `The carrier no longer holds ${e164}. GildOps stops offering it; its ${assignments} ${assignments === 1 ? 'assignment stays' : 'assignments stay'} as history.`
              : `${e164} is returned to the carrier and cannot be got back. Calls to it stop reaching this business.${assignments ? ` Its ${assignments} ${assignments === 1 ? 'assignment stays' : 'assignments stay'} as history.` : ''}`
          }
          pending={release.pending}
        />
      </div>
      <ErrorText role="alert">{register.state.error ?? configure.state.error ?? release.state.error}</ErrorText>
    </div>
  );
}

const COUNTRIES = [
  { value: 'CA', label: 'Canada' },
  { value: 'US', label: 'United States' },
  { value: 'GB', label: 'United Kingdom' },
  { value: 'AU', label: 'Australia' },
  { value: 'IE', label: 'Ireland' },
  { value: 'NZ', label: 'New Zealand' },
];
const TYPES = [
  { value: 'local', label: 'Local' },
  { value: 'mobile', label: 'Mobile' },
  { value: 'toll_free', label: 'Toll-free' },
];

/** Search the carrier's available numbers, see the monthly price, and buy one after confirming. */
export function BuyNumberDialog({ organizationId }: { organizationId: string }) {
  const [open, setOpen] = useState(false);
  const [search, runSearch, searching] = useActionState(searchNumbersAction, NUMBER_SEARCH_INITIAL);
  const ids = useId().replace(/:/g, '');

  const price = search.quote?.monthly && search.quote.currency ? `${search.quote.currency} ${search.quote.monthly}` : null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="small">Buy number</Button>
      </DialogTrigger>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Buy a number</DialogTitle>
        </DialogHeader>
        <form action={runSearch} className="grid gap-3 @min-[32rem]:grid-cols-2">
          <input type="hidden" name="organizationId" value={organizationId} />
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`country-${ids}`}>Country</FieldLabel>
            <SelectField id={`country-${ids}`} name="country" defaultValue={search.query?.country ?? 'CA'} options={COUNTRIES} />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`type-${ids}`}>Type</FieldLabel>
            <SelectField id={`type-${ids}`} name="numberType" defaultValue={search.query?.numberType ?? 'local'} options={TYPES} />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`area-${ids}`}>Area code</FieldLabel>
            <TextInput id={`area-${ids}`} name="areaCode" inputMode="numeric" maxLength={4} pattern="[0-9]{2,4}" />
          </div>
          <div className="flex flex-col gap-1">
            <FieldLabel htmlFor={`contains-${ids}`}>Contains digits</FieldLabel>
            <TextInput id={`contains-${ids}`} name="contains" inputMode="numeric" maxLength={10} pattern="[0-9]{2,10}" />
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2"><Checkbox name="voice" defaultChecked /> Voice</label>
            <label className="flex items-center gap-2"><Checkbox name="sms" /> SMS</label>
          </div>
          <div className="flex justify-end">
            <Button type="submit" tone="secondary" size="small" disabled={searching}>{searching ? 'Searching…' : 'Search'}</Button>
          </div>
        </form>
        <ErrorText role="alert">{search.error}</ErrorText>
        {search.query && !search.error ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm">{price ? `${price} a month; the first month is charged when you buy.` : 'The carrier did not state a price, so these cannot be bought now.'}</p>
            <DataTable
              rows={search.numbers}
              rowKey={(row) => row.e164}
              empty="No numbers match."
              columns={[
                { key: 'number', header: 'Number', emphasis: 'primary', cell: (row) => row.friendlyName ?? row.e164 },
                { key: 'place', header: 'Place', cell: (row) => [row.locality, row.region].filter(Boolean).join(', ') || '—' },
                {
                  key: 'capabilities',
                  header: 'Supports',
                  cell: (row) => (['voice', 'sms', 'mms'] as const).filter((key) => row.capabilities[key]).map((key) => key.toUpperCase()).join(', ') || '—',
                },
              ]}
              actions={(row) =>
                price && search.query ? (
                  <PurchaseButton
                    organizationId={organizationId}
                    e164={row.e164}
                    country={search.query.country}
                    numberType={search.query.numberType}
                    monthly={search.quote!.monthly!}
                    currency={search.quote!.currency!}
                    onBought={() => setOpen(false)}
                  />
                ) : null
              }
            />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PurchaseButton(props: { organizationId: string; e164: string; country: string; numberType: string; monthly: string; currency: string; onBought: () => void }) {
  const purchase = useNumberCommand(purchaseNumberAction);
  const formId = `buy-${useId().replace(/:/g, '')}`;
  const { onBought } = props;
  useEffect(() => {
    if (purchase.state.done) onBought();
  }, [purchase.state.done, onBought]);
  return (
    <div className="flex flex-col items-end gap-1">
      <form id={formId} action={purchase.run}>
        <input type="hidden" name="organizationId" value={props.organizationId} />
        <input type="hidden" name="e164" value={props.e164} />
        <input type="hidden" name="country" value={props.country} />
        <input type="hidden" name="numberType" value={props.numberType} />
        <input type="hidden" name="monthly" value={props.monthly} />
        <input type="hidden" name="currency" value={props.currency} />
      </form>
      <ConfirmSubmit
        formId={formId}
        label="Buy"
        tone="primary"
        confirmLabel={`Buy ${props.e164}`}
        description={`${props.currency} ${props.monthly} a month, first month charged now. The number is added to this business's calling account with its calls pointed at GildOps.`}
        pending={purchase.pending}
        ariaLabel={`Buy ${props.e164}`}
      />
      <ErrorText role="alert">{purchase.state.error}</ErrorText>
    </div>
  );
}
