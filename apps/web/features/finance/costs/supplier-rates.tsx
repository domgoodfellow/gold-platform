'use client';

import { useActionState, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { changeCostModelAction, recordSupplierRateAction } from '@/features/finance/costs/actions';
import { COST_MODEL_INITIAL, SUPPLIER_RATE_INITIAL } from '@/features/finance/costs/action-states';
import {
  PageDrawer,
  PageDrawerContent,
  PageDrawerHeader,
  PageDrawerTitle,
  PageDrawerTrigger,
} from '@/components/panels/page-drawer';
import { Section, SectionHeading } from '@/components/surfaces/section';
import { Button } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { ErrorText, FieldLabel, TextInput } from '@/components/controls/inputs';
import { DefinitionList, Detail } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import type { Meter, Provider, ProviderCostMeter, ProviderCostRate } from '@/lib/domain/commercial/catalogue';
import { formatMicrosMoney } from '@/lib/domain/commercial/economics';
import { coverageCost, type ComponentCoverage, type MeterCoverage, type SupplierOption } from '@/lib/domain/commercial/cost-coverage';
import { formatMicros } from '@/lib/domain/pricing/money-input';
import { SelectField } from '@/components/controls/select-field';

/** Records a supplier's rate for one unit of usage, effective from a moment; earlier versions stay in its history. */
export function AddSupplierRate({
  organizationId,
  providers,
  meters,
  costMeters,
}: {
  organizationId: string;
  providers: Provider[];
  meters: Meter[];
  costMeters: ProviderCostMeter[];
}) {
  const [state, action, pending] = useActionState(recordSupplierRateAction, SUPPLIER_RATE_INITIAL);
  const [open, setOpen] = useState(false);
  const [handled, setHandled] = useState(state);
  if (state !== handled) {
    setHandled(state);
    if (state.recorded) setOpen(false);
  }
  useEffect(() => {
    if (state.recorded) toast.success('Rate recorded.');
  }, [state]);
  return (
    <PageDrawer widthKey="finance.supplier-rate.create" open={open} onOpenChange={setOpen}>
      <PageDrawerTrigger asChild><Button>Add rate</Button></PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>Add rate</PageDrawerTitle></PageDrawerHeader>
        <form action={action} className="flex flex-col gap-4 px-4">
          <input type="hidden" name="organizationId" value={organizationId} />
          <div className="grid gap-1"><FieldLabel htmlFor="vendor-provider">Supplier</FieldLabel><SelectField id="vendor-provider" name="providerKey" required options={[{ value: '', label: 'Choose supplier' }, ...providers.map((provider) => ({ value: provider.key, label: provider.label }))]} /></div>
          <div className="grid gap-1"><FieldLabel htmlFor="vendor-cost-meter">Service</FieldLabel><SelectField id="vendor-cost-meter" name="costMeterKey" required options={[{ value: '', label: 'Choose service' }, ...costMeters.map((meter) => ({ value: meter.key, label: meter.label }))]} /></div>
          <div className="grid gap-1"><FieldLabel htmlFor="vendor-commercial-meter">Usage it is for</FieldLabel><SelectField id="vendor-commercial-meter" name="commercialMeterId" required options={[{ value: '', label: 'Choose usage' }, ...meters.map((meter) => ({ value: meter.id, label: meter.label }))]} /></div>
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <div className="grid gap-1"><FieldLabel htmlFor="vendor-rate">Price for one unit</FieldLabel><TextInput id="vendor-rate" name="amount" inputMode="decimal" placeholder="0.0140" required /></div>
            <div className="grid gap-1"><FieldLabel htmlFor="vendor-currency">Currency</FieldLabel><TextInput id="vendor-currency" name="currency" defaultValue="USD" minLength={3} maxLength={3} required /></div>
          </div>
          <div className="grid gap-1"><FieldLabel htmlFor="vendor-effective">Effective from (blank for now)</FieldLabel><TextInput id="vendor-effective" name="effectiveFrom" type="datetime-local" /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1"><FieldLabel htmlFor="vendor-region">Region</FieldLabel><TextInput id="vendor-region" name="region" placeholder="CA or Global" /></div>
            <div className="grid gap-1"><FieldLabel htmlFor="vendor-direction">Direction</FieldLabel><SelectField id="vendor-direction" name="direction" options={[{ value: '', label: 'Any' }, { value: 'inbound', label: 'Inbound' }, { value: 'outbound', label: 'Outbound' }]} /></div>
          </div>
          <div className="grid gap-1"><FieldLabel htmlFor="vendor-resource">Resource type</FieldLabel><TextInput id="vendor-resource" name="resourceType" /></div>
          <div className="grid gap-1"><FieldLabel htmlFor="vendor-source">Source</FieldLabel><TextInput id="vendor-source" name="source" placeholder="Vendor API, invoice, or verified rate card" required /></div>
          <div className="grid gap-1"><FieldLabel htmlFor="vendor-note">Note</FieldLabel><TextInput id="vendor-note" name="note" /></div>
          <ErrorText role="alert">{state.error}</ErrorText>
          <Button type="submit" disabled={pending} className="w-fit">{pending ? 'Adding…' : 'Add rate'}</Button>
        </form>
      </PageDrawerContent>
    </PageDrawer>
  );
}

export function SupplierRateDrawer({ rate, history, label }: { rate: ProviderCostRate; history: ProviderCostRate[]; label: string }) {
  return (
    <PageDrawer widthKey="finance.supplier-rate.detail">
      <PageDrawerTrigger className="font-medium underline-offset-4 hover:underline">{label}</PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>{label}</PageDrawerTitle><p className="text-sm text-muted">{rate.providerKey}</p></PageDrawerHeader>
        <DefinitionList className="px-4">
          <Detail label="Region">{rate.region ?? 'Global'}</Detail>
          <Detail label="Rate">{formatMicrosMoney(rate.unitAmountMicros, rate.currency, 4)}</Detail>
          <Detail label="Effective">{new Date(rate.effectiveFrom).toLocaleDateString()} → {rate.effectiveTo ? new Date(rate.effectiveTo).toLocaleDateString() : 'current'}</Detail>
          <Detail label="Source">{rate.source}</Detail>
          <Detail label="Imported">{new Date(rate.importedAt).toLocaleString()}</Detail>
        </DefinitionList>
        <Section className="mx-4">
          <SectionHeading>History</SectionHeading>
          <div className="mt-3"><DataTable rows={history} rowKey={(item) => item.id} empty="No earlier versions." columns={[
            { key: 'effective', header: 'Effective', emphasis: 'primary', cell: (item) => new Date(item.effectiveFrom).toLocaleDateString() },
            { key: 'rate', header: 'Rate', numeric: true, cell: (item) => formatMicrosMoney(item.unitAmountMicros, item.currency, 4) },
            { key: 'source', header: 'Source', cell: (item) => item.source },
          ]} /></div>
        </Section>
      </PageDrawerContent>
    </PageDrawer>
  );
}

type CoverageContext = {
  organizationId: string;
  currency: string;
  mayManage: boolean;
  suppliers: Record<string, string>;
  services: Record<string, { label: string; unit: string }>;
};

/** One change to the cost model as a form: its hidden fields, and the reason it was refused. */
function useCostModelForm() {
  const [state, action, pending] = useActionState(changeCostModelAction, COST_MODEL_INITIAL);
  useEffect(() => {
    if (state.saved) toast.success(state.saved);
  }, [state]);
  return { state, action, pending };
}

function Hidden({ values }: { values: Record<string, string | number | null> }) {
  return <>{Object.entries(values).map(([name, value]) => <input key={name} type="hidden" name={name} value={value ?? ''} />)}</>;
}

/** The missing rate of one cost. Supplier, service, usage and scope are the cost's own, so only the price and its source are asked. */
function MissingRateForm({ component, unit, organizationId }: { component: ComponentCoverage; unit: string; organizationId: string }) {
  const [state, action, pending] = useActionState(recordSupplierRateAction, SUPPLIER_RATE_INITIAL);
  const id = useId();
  useEffect(() => {
    if (state.recorded) toast.success('Rate recorded.');
  }, [state]);
  return (
    <form action={action} className="grid gap-3">
      <Hidden values={{ organizationId, providerKey: component.providerKey, commercialMeterId: component.meterId, costMeterKey: component.costMeterKey, region: component.region, direction: component.direction, resourceType: component.resourceType }} />
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <div className="grid gap-1"><FieldLabel htmlFor={`${id}-amount`}>Price for one {unit}</FieldLabel><TextInput id={`${id}-amount`} name="amount" inputMode="decimal" required /></div>
        <div className="grid gap-1"><FieldLabel htmlFor={`${id}-currency`}>Currency</FieldLabel><TextInput id={`${id}-currency`} name="currency" defaultValue="USD" minLength={3} maxLength={3} required /></div>
      </div>
      <div className="grid gap-1"><FieldLabel htmlFor={`${id}-source`}>Source</FieldLabel><TextInput id={`${id}-source`} name="source" placeholder="Price page or invoice" required /></div>
      <ErrorText role="alert">{state.error}</ErrorText>
      <Button type="submit" size="small" disabled={pending} className="w-fit">{pending ? 'Adding…' : 'Add rate'}</Button>
    </form>
  );
}

function UseSupplier({ values, label, supplier }: { values: Record<string, string | number | null>; label: string; supplier: string }) {
  const { state, action, pending } = useCostModelForm();
  return (
    <form action={action} className="grid justify-items-end gap-1">
      <Hidden values={values} />
      <Button type="submit" size="small" tone="secondary" disabled={pending} aria-label={`${label} ${supplier}`}>{pending ? 'Saving…' : label}</Button>
      <ErrorText role="alert">{state.error}</ErrorText>
    </form>
  );
}

function RemoveCost({ component, label, organizationId }: { component: ComponentCoverage; label: string; organizationId: string }) {
  const { state, action, pending } = useCostModelForm();
  const id = useId();
  return (
    <form id={id} action={action} className="grid justify-items-end gap-1">
      <Hidden values={{ organizationId, intent: 'remove', meterId: component.meterId, componentKey: component.key }} />
      <ConfirmSubmit formId={id} label="Remove" confirmLabel="Remove cost" tone="text" pending={pending} ariaLabel={`Remove ${label}`} description={`Package estimates stop counting ${label}. Its recorded rates stay.`} />
      <ErrorText role="alert">{state.error}</ErrorText>
    </form>
  );
}

function AddCost({ meterId, context }: { meterId: string; context: CoverageContext }) {
  const { state, action, pending } = useCostModelForm();
  const [open, setOpen] = useState(false);
  const [handled, setHandled] = useState(state);
  if (state !== handled) {
    setHandled(state);
    if (state.saved) setOpen(false);
  }
  const id = useId();
  if (!open) return <Button type="button" tone="secondary" size="small" className="w-fit" onClick={() => setOpen(true)}>Add cost</Button>;
  return (
    <form action={action} className="grid gap-3">
      <Hidden values={{ organizationId: context.organizationId, intent: 'add', meterId }} />
      <div className="grid gap-1"><FieldLabel htmlFor={`${id}-supplier`}>Supplier</FieldLabel><SelectField id={`${id}-supplier`} name="providerKey" required options={[{ value: '', label: 'Choose supplier' }, ...Object.entries(context.suppliers).map(([value, label]) => ({ value, label }))]} /></div>
      <div className="grid gap-1"><FieldLabel htmlFor={`${id}-service`}>Service</FieldLabel><SelectField id={`${id}-service`} name="costMeterKey" required options={[{ value: '', label: 'Choose service' }, ...Object.entries(context.services).map(([value, service]) => ({ value, label: service.label }))]} /></div>
      <div className="grid grid-cols-3 gap-3">
        <div className="grid gap-1"><FieldLabel htmlFor={`${id}-quantity`}>Quantity</FieldLabel><TextInput id={`${id}-quantity`} name="quantity" inputMode="decimal" defaultValue="1" required /></div>
        <div className="grid gap-1"><FieldLabel htmlFor={`${id}-region`}>Region</FieldLabel><TextInput id={`${id}-region`} name="region" placeholder="Any" /></div>
        <div className="grid gap-1"><FieldLabel htmlFor={`${id}-direction`}>Direction</FieldLabel><SelectField id={`${id}-direction`} name="direction" options={[{ value: '', label: 'Any' }, { value: 'inbound', label: 'Inbound' }, { value: 'outbound', label: 'Outbound' }]} /></div>
      </div>
      <ErrorText role="alert">{state.error}</ErrorText>
      <div className="flex gap-2">
        <Button type="submit" size="small" disabled={pending}>{pending ? 'Adding…' : 'Add cost'}</Button>
        <Button type="button" size="small" tone="text" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}

/** What makes up one unit of usage: each supplier cost with its rate or the form to add it, and who else could supply it. */
export function CostCoverageDrawer({ coverage, context }: { coverage: MeterCoverage; context: CoverageContext }) {
  const { meter } = coverage;
  const supplierName = (key: string) => context.suppliers[key] ?? key;
  const serviceName = (key: string) => context.services[key]?.label ?? key;
  const option = (item: SupplierOption, values: Record<string, string | number | null>) => (
    <li key={`${item.providerKey}-${item.costMeterKey}-${item.region}-${item.direction}-${item.resourceType}`} className="flex items-center justify-between gap-3 py-2 text-sm">
      <span>{supplierName(item.providerKey)}</span>
      <span className="flex items-center gap-3">
        <span className="tabular-nums">{item.unitCostMicros === null ? 'No exchange rate' : coverageCost(item.unitCostMicros, meter, context.currency)}</span>
        {context.mayManage ? <UseSupplier label="Choose" supplier={supplierName(item.providerKey)} values={{ organizationId: context.organizationId, meterId: meter.id, providerKey: item.providerKey, ...values }} /> : null}
      </span>
    </li>
  );
  return (
    <PageDrawer widthKey="finance.cost-coverage.detail">
      <PageDrawerTrigger className="font-medium underline-offset-4 hover:underline">{meter.label}</PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>{meter.label}</PageDrawerTitle></PageDrawerHeader>
        <div className="grid gap-6 px-4 pb-6">
          <DefinitionList>
            <Detail label="Cost">{coverageCost(coverage.unitCostMicros, meter, context.currency)}</Detail>
          </DefinitionList>
          {coverage.components.map((component) => (
            <Section key={component.key} className="grid gap-3">
              <div className="flex items-start justify-between gap-3">
                <SectionHeading>{serviceName(component.costMeterKey)}</SectionHeading>
                {context.mayManage ? <RemoveCost component={component} label={serviceName(component.costMeterKey)} organizationId={context.organizationId} /> : null}
              </div>
              <DefinitionList>
                <Detail label="Supplier">{supplierName(component.providerKey)}</Detail>
                <Detail label="Quantity">{component.quantity}</Detail>
                <Detail label="Rate">{component.rate ? formatMicros(component.rate.micros, component.rate.currency) : 'Missing'}</Detail>
                {component.rate ? <Detail label="Cost">{component.unitCostMicros === null ? `No ${component.rate.currency} to ${context.currency} exchange rate` : coverageCost(component.unitCostMicros, meter, context.currency)}</Detail> : null}
              </DefinitionList>
              {component.state === 'missing_rate' && context.mayManage ? <MissingRateForm component={component} unit={(context.services[component.costMeterKey]?.unit ?? 'unit').replaceAll('_', ' ')} organizationId={context.organizationId} /> : null}
              {component.alternatives.length ? (
                <div className="grid gap-1">
                  <h3 className="text-sm font-medium">Other suppliers</h3>
                  <ul className="divide-y divide-border">{component.alternatives.map((item) => option(item, { intent: 'supplier', componentKey: component.key }))}</ul>
                </div>
              ) : null}
            </Section>
          ))}
          {coverage.options.length ? (
            <Section className="grid gap-1">
              <SectionHeading>Suppliers with a rate</SectionHeading>
              <ul className="divide-y divide-border">{coverage.options.map((item) => option(item, { intent: 'add', costMeterKey: item.costMeterKey, region: item.region, direction: item.direction, resourceType: item.resourceType, quantity: 1 }))}</ul>
            </Section>
          ) : null}
          {context.mayManage ? <AddCost meterId={meter.id} context={context} /> : null}
        </div>
      </PageDrawerContent>
    </PageDrawer>
  );
}
