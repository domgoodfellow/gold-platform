'use client';

import { useActionState, useId, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, X } from 'lucide-react';
import { toast } from 'sonner';
import { simulatePackageAction, saveDraftScenarioAction } from '@/features/finance/economics/actions';
import { DRAFT_SCENARIO_INITIAL, type DraftScenarioState } from '@/features/finance/economics/action-states';
import {
  BillingBasis, CalculationDetail, CandidateComparison, CostBreakdown, HeadlineMetrics, IncompleteNotice, PROFILE_LABEL, StatusPill, UsageSensitivity,
  formatQuantity, inputUnit, quantityFromInput, quantityToInput,
} from '@/features/finance/economics/simulation-results';
import { CurrencyField } from '@/features/locale/locale-fields';
import {
  PageDrawer, PageDrawerActions, PageDrawerBody, PageDrawerContent, PageDrawerFooter, PageDrawerHeader, PageDrawerTitle, PageDrawerTrigger,
} from '@/components/panels/page-drawer';
import { Button } from '@/components/controls/button';
import { FormError, FormField } from '@/components/controls/form';
import { ErrorText, FieldLabel, Hint, TextArea, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { useDrawerFormSubmit } from '@/components/controls/use-drawer-form-submit';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { OperationalPanel } from '@/components/operational/primitives';
import { cx } from '@/components/class-names';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { MAX_CANDIDATE_PRICES, parseCustomQuantities, parseMonthlyPrice } from '@/lib/domain/commercial/scenario-inputs';
import { DomainError } from '@/lib/domain/errors';
import { currencyPrecision } from '@/lib/domain/pricing/planning';
import type { DraftScenarioSummary, PackageSimulation, PriceBasis, SimulationProfile, SimulationSource } from '@/lib/domain/commercial/package-economics';

type Option = { id: string; label: string };
type Props = {
  organizationId: string;
  mayManage: boolean;
  defaultCurrency: string;
  plans: Option[];
  addons: Option[];
  organizations: Option[];
  drafts: DraftScenarioSummary[];
  meters: Array<{ id: string; description: string; unit: string }>;
  initial: PackageSimulation;
};

const PROFILES: SimulationProfile[] = ['low', 'expected', 'heavy', 'max_allowance', 'custom'];
const SOURCE_LABEL: Record<SimulationSource['type'], string> = { plan_default: 'Plan price', draft_scenario: 'Draft scenario', organization_agreement: 'Business agreement' };
const CUSTOM_PRICE = 'custom';
const BASIS_LABEL: Record<PriceBasis, string> = { month: 'Monthly price', year: 'Annual price' };
/** Simulated, published and agreed figures never read alike (ADR-057). */
const SOURCE_KIND: Record<SimulationSource['type'], string> = { plan_default: 'Published plan price', draft_scenario: 'Draft · not an agreed price', organization_agreement: 'Agreed with this business' };

function sourceOptions(type: SimulationSource['type'], props: Props): Option[] {
  if (type === 'plan_default') return props.plans;
  if (type === 'draft_scenario') return props.drafts.map((draft) => ({ id: draft.id, label: draft.name }));
  return props.organizations;
}

/**
 * A reference-customer scenario: candidate prices, counts and expected usage for one plan. One
 * field per candidate price, each checked on its own; a blank field is an unused slot, never a
 * price of zero. A refused save keeps what was typed.
 */
type DrawerProps = Pick<Props, 'organizationId' | 'plans' | 'addons' | 'meters' | 'defaultCurrency'>;

export function DraftScenarioDrawer(props: DrawerProps) {
  const [open, setOpen] = useState(false);
  // Each opening is a new form: a refusal from an earlier attempt never shows against empty fields.
  const [opening, setOpening] = useState(0);
  return (
    <PageDrawer widthKey="finance.scenario.create" open={open} onOpenChange={(next) => { if (next) setOpening((count) => count + 1); setOpen(next); }}>
      <PageDrawerTrigger asChild><Button type="button" tone="secondary">New draft scenario</Button></PageDrawerTrigger>
      <DraftScenarioForm key={opening} {...props} onSaved={() => setOpen(false)} />
    </PageDrawer>
  );
}

function DraftScenarioForm({ organizationId, plans, addons, meters, defaultCurrency, onSaved }: DrawerProps & { onSaved: () => void }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(async (previous: DraftScenarioState, data: FormData) => {
    const next = await saveDraftScenarioAction(previous, data);
    if (next.saved) {
      toast.success('Scenario saved.');
      onSaved();
      router.refresh();
    }
    return next;
  }, DRAFT_SCENARIO_INITIAL);
  const { onSubmit, errorRef } = useDrawerFormSubmit(formAction, state, pending);
  const [slots, setSlots] = useState<number[]>([0]);
  const next = useRef(1);
  const id = useId();
  const errors = state.fieldErrors;
  return (
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>New draft scenario</PageDrawerTitle></PageDrawerHeader>
        <PageDrawerBody>
          <form id={id} onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
            <input type="hidden" name="organizationId" value={organizationId} />
            <FormField id={`${id}-name`} label="Name" error={errors.name}>{(field) => <TextInput {...field} name="name" placeholder="Mid-size service team" maxLength={200} />}</FormField>
            <FormField id={`${id}-notes`} label="Notes" optional>{(field) => <TextArea {...field} name="notes" rows={2} />}</FormField>
            <FormField id={`${id}-plan`} label="Plan" error={errors.planId}>{(field) => <SelectField {...field} name="planId" options={plans.map((plan) => ({ value: plan.id, label: plan.label }))} />}</FormField>
            <div><CurrencyField id={`${id}-currency`} defaultValue={defaultCurrency} hint="" /><ErrorText>{errors.currency}</ErrorText></div>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">Candidate monthly prices</legend>
              {slots.map((slot, index) => {
                const name = `candidatePrice:${slot}`;
                return (
                  <div key={slot} className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <TextInput name={name} inputMode="decimal" autoComplete="off" aria-label={`Candidate price ${index + 1}`} aria-invalid={errors[name] ? true : undefined} aria-describedby={errors[name] ? `${id}-${slot}-error` : undefined} placeholder="0.00" className="max-w-40" />
                      {slots.length > 1 ? <Button type="button" tone="text" size="small" aria-label={`Remove candidate price ${index + 1}`} onClick={() => setSlots((current) => current.filter((item) => item !== slot))}><X aria-hidden /></Button> : null}
                    </div>
                    <ErrorText id={`${id}-${slot}-error`}>{errors[name]}</ErrorText>
                  </div>
                );
              })}
              {slots.length < MAX_CANDIDATE_PRICES ? <Button type="button" tone="text" size="small" className="w-fit" onClick={() => setSlots((current) => [...current, next.current++])}><Plus aria-hidden />Add price</Button> : null}
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField id={`${id}-seats`} label="Seats" optional error={errors.expectedSeats}>{(field) => <TextInput {...field} name="expectedSeats" inputMode="numeric" />}</FormField>
              <FormField id={`${id}-resources`} label="Resources" optional error={errors.expectedResourceCount}>{(field) => <TextInput {...field} name="expectedResourceCount" inputMode="numeric" />}</FormField>
            </div>
            {meters.length ? <fieldset className="flex flex-col gap-3">
              <legend className="mb-1 text-sm font-medium">Expected monthly usage</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                {meters.map((meter) => <FormField key={meter.id} id={`${id}-${meter.id}`} label={`${meter.description} (${inputUnit(meter.unit)})`} optional error={errors[`usage:${meter.id}`]}>{(field) => <TextInput {...field} name={`usage:${meter.id}`} inputMode="decimal" />}</FormField>)}
              </div>
            </fieldset> : null}
            {addons.length ? <fieldset className="flex flex-col gap-2"><legend className="mb-1 text-sm font-medium">Add-ons</legend>{addons.map((addon) => <label key={addon.id} className="flex items-center gap-2 text-sm"><input type="checkbox" name="addonPlanId" value={addon.id} />{addon.label}</label>)}</fieldset> : null}
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">Other direct cost</legend>
              <div className="grid grid-cols-[1fr_8rem] gap-3">
                <TextInput name="directCostLabel" aria-label="Direct cost description" placeholder="Support allocation" />
                <TextInput name="directCostAmount" inputMode="decimal" aria-label="Direct cost per month" aria-invalid={errors.directCostAmount ? true : undefined} placeholder="0.00" />
              </div>
              <ErrorText>{errors.directCostAmount}</ErrorText>
            </fieldset>
            <Hint>Saving creates no agreed price, subscription or invoice.</Hint>
            <div ref={errorRef} tabIndex={-1} className="outline-none"><FormError>{state.error}</FormError></div>
          </form>
        </PageDrawerBody>
        <PageDrawerFooter><PageDrawerActions primary={<Button type="submit" form={id} disabled={pending}>{pending ? 'Saving…' : 'Save scenario'}</Button>} /></PageDrawerFooter>
      </PageDrawerContent>
  );
}

/**
 * Finance → Planning → Package simulator. Every change recalculates on the server at current rates;
 * a response that arrives after a newer request is dropped. The chosen price, its basis (monthly or
 * annual) and the usage profile carry across recalculations; changing what is simulated or the basis
 * starts again from that source's own price. Nothing is saved.
 */
export function PackageSimulator(props: Props) {
  const [sourceType, setSourceType] = useState<SimulationSource['type']>(props.initial.result.sourceType);
  const [sourceId, setSourceId] = useState(props.initial.result.sourceId);
  const [profile, setProfile] = useState<SimulationProfile>(props.initial.result.profile);
  const [basis, setBasis] = useState<PriceBasis>(props.initial.result.priceBasis);
  // undefined: the source's own price; a number or null: the one chosen here.
  const [candidate, setCandidate] = useState<number | null | undefined>(undefined);
  const [customQuantities, setCustomQuantities] = useState<Record<string, number>>({});
  const [simulation, setSimulation] = useState(props.initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const latest = useRef(0);
  const result = simulation.result;
  const options = sourceOptions(sourceType, props);

  const run = (next: { sourceType?: SimulationSource['type']; sourceId?: string; profile?: SimulationProfile; candidate?: number | null; customQuantities?: Record<string, number>; basis?: PriceBasis; reset?: boolean }) => {
    const nextType = next.sourceType ?? sourceType;
    // A new source opens on its own basis (monthly where recorded); a draft's candidates are monthly.
    const nextBasis = next.basis ?? (next.sourceType ? undefined : basis);
    const nextId = next.sourceId ?? sourceId;
    const nextProfile = next.profile ?? profile;
    const nextCandidate = next.reset ? undefined : 'candidate' in next ? next.candidate : candidate;
    const nextCustom = next.reset ? {} : next.customQuantities ?? customQuantities;
    if (!nextId) return;
    const ticket = ++latest.current;
    startTransition(async () => {
      const response = await simulatePackageAction({
        organizationId: props.organizationId, sourceType: nextType, sourceId: nextId, profile: nextProfile,
        candidateAmountMinor: nextCandidate, customQuantities: nextProfile === 'custom' ? nextCustom : undefined,
        priceBasis: nextType === 'draft_scenario' ? undefined : nextBasis,
      });
      if (ticket !== latest.current) return;
      if (response.error !== null) { setError(response.error); return; }
      setSimulation(response.data);
      setBasis(response.data.result.priceBasis);
      setError(null);
    });
  };

  const chooseSource = (type: SimulationSource['type'], id: string) => {
    setSourceType(type);
    setSourceId(id);
    setCandidate(undefined);
    setCustomQuantities({});
    // The address names what is simulated, so a reload or a shared link opens the same one.
    if (id) address({ source: type, id, basis: null });
    run({ sourceType: type, sourceId: id, reset: true });
  };

  const chooseBasis = (next: PriceBasis) => {
    setBasis(next);
    setCandidate(undefined);
    address({ basis: next });
    run({ basis: next, reset: true });
  };

  const comparisons = simulation.comparisons.some((item) => item.candidateAmountMinor === result.candidateAmountMinor) ? simulation.comparisons : [...simulation.comparisons, result];

  return (
    <div className="grid items-start gap-(--page-gap) lg:grid-cols-[minmax(16rem,5fr)_minmax(0,11fr)]">
      <OperationalPanel title="Assumptions" action={props.mayManage ? <DraftScenarioDrawer organizationId={props.organizationId} plans={props.plans} addons={props.addons} meters={props.meters} defaultCurrency={props.defaultCurrency} /> : undefined}>
        <div className="flex flex-col gap-4">
          <div className="grid gap-1">
            <FieldLabel htmlFor="simulation-source-type">Simulate</FieldLabel>
            <SelectField id="simulation-source-type" value={sourceType} onValueChange={(value) => { const type = value as SimulationSource['type']; chooseSource(type, sourceOptions(type, props)[0]?.id ?? ''); }} options={Object.entries(SOURCE_LABEL).map(([value, label]) => ({ value, label }))} />
          </div>
          <div className="grid gap-1">
            <FieldLabel htmlFor="simulation-source">{sourceType === 'organization_agreement' ? 'Business' : sourceType === 'draft_scenario' ? 'Scenario' : 'Plan'}</FieldLabel>
            <SelectField id="simulation-source" value={sourceId} onValueChange={(value) => chooseSource(sourceType, value)} options={options.length ? options.map((option) => ({ value: option.id, label: option.label })) : [{ value: '', label: 'None available' }]} />
          </div>
          {sourceType !== 'draft_scenario' ? (
            <div className="grid gap-1">
              <FieldLabel htmlFor="simulation-basis">Price basis</FieldLabel>
              <SelectField id="simulation-basis" value={basis} disabled={pending} onValueChange={(value) => chooseBasis(value as PriceBasis)}
                options={(['month', 'year'] as const).map((value) => ({ value, label: `${BASIS_LABEL[value]}${simulation.priceBases.includes(value) ? '' : ' · none recorded'}` }))} />
            </div>
          ) : null}
          <PriceChoice key={`${result.priceBasis}:${result.sourceType}:${result.sourceId}:${simulation.comparisons.some((item) => item.candidateAmountMinor === result.candidateAmountMinor) ? result.candidateAmountMinor : CUSTOM_PRICE}`} comparisons={simulation.comparisons.map((item) => item.candidateAmountMinor)} selected={result.candidateAmountMinor} currency={result.currency} basis={result.priceBasis} disabled={pending}
            onChoose={(amount) => { setCandidate(amount); run({ candidate: amount }); }} />
          <div className="grid gap-1">
            <FieldLabel htmlFor="simulation-profile">Usage</FieldLabel>
            <SelectField id="simulation-profile" value={profile} onValueChange={(value) => { const next = value as SimulationProfile; setProfile(next); run({ profile: next }); }} options={PROFILES.map((value) => ({ value, label: PROFILE_LABEL[value] }))} />
          </div>
          {profile === 'custom' ? <CustomQuantities key={`${result.sourceType}:${result.sourceId}`} simulation={simulation} values={customQuantities} disabled={pending}
            onApply={(quantities) => { setCustomQuantities(quantities); run({ customQuantities: quantities }); }} /> : null}
          <DefinitionList className="border-t border-border pt-4 sm:grid-cols-[minmax(6rem,auto)_1fr]">
            <Detail label="Plan">{result.planLabel}</Detail>
            <Detail label="Price">{result.priceSource}</Detail>
            <Detail label="Add-ons">{result.selectedAddons.join(', ') || 'None'}</Detail>
            <Detail label="Margin target">{result.targetMargin === null ? 'None recorded' : `${(result.targetMargin * 100).toFixed(1)}%`}</Detail>
          </DefinitionList>
          <Hint weight="subtle" className="text-xs">Based on current rates</Hint>
          <ErrorText role="alert">{error}</ErrorText>
        </div>
      </OperationalPanel>

      <section aria-label="Results" aria-busy={pending} className={cx('flex min-w-0 flex-col gap-(--page-gap) transition-opacity', pending && 'opacity-70')}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">{result.sourceType === 'draft_scenario' ? result.sourceLabel : result.planLabel}</h2>
          <Badge>{SOURCE_KIND[result.sourceType]}</Badge>
          <StatusPill status={result.status} />
          <span className="text-sm text-muted">{PROFILE_LABEL[result.profile]} usage</span>
        </div>
        <IncompleteNotice result={result} organizationId={props.organizationId} mayManageCosts={props.mayManage} />
        <HeadlineMetrics result={result} />
        <BillingBasis result={result} />
        <CandidateComparison comparisons={comparisons} selected={result.candidateAmountMinor} disabled={pending} onSelect={(amount) => { setCandidate(amount); run({ candidate: amount }); }} />
        <UsageSensitivity sensitivity={simulation.sensitivity} selected={result.profile} onSelect={(next) => { if (next === profile) return; setProfile(next); run({ profile: next }); }} />
        <CostBreakdown result={result} />
        <CalculationDetail result={result} />
      </section>
    </div>
  );
}

/** Minor units back to the decimal text a person types, in the currency's own precision. */
function majorUnits(amountMinor: number, currency: string): string {
  const digits = currencyPrecision(currency) ?? 2;
  return (amountMinor / 10 ** digits).toFixed(digits);
}

/** Changes the address's own parameters and keeps the rest (the Planning view among them); `null` removes one. */
function address(changes: Record<string, string | null>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  window.history.replaceState(null, '', url);
}

/** The simulated price in its basis: one of the source's candidates, or a price typed here. Remounted when the price changes elsewhere. */
function PriceChoice({ comparisons, selected, currency, basis, disabled, onChoose }: { comparisons: (number | null)[]; selected: number | null; currency: string; basis: PriceBasis; disabled: boolean; onChoose: (amount: number | null) => void }) {
  const candidates = comparisons.filter((amount): amount is number => amount !== null);
  const typed = selected !== null && !candidates.includes(selected);
  const [mode, setMode] = useState(typed ? CUSTOM_PRICE : String(selected));
  const [custom, setCustom] = useState(typed ? majorUnits(selected, currency) : '');
  const [error, setError] = useState<string | null>(null);
  const apply = () => {
    try {
      onChoose(parseMonthlyPrice(custom, currency));
      setError(null);
    } catch (refused) {
      setError(refused instanceof DomainError ? refused.message : 'Enter a valid amount.');
    }
  };
  return (
    <div className="grid gap-1">
      <FieldLabel htmlFor="simulation-price">{BASIS_LABEL[basis]}</FieldLabel>
      <SelectField id="simulation-price" value={mode} disabled={disabled}
        onValueChange={(value) => { setMode(value); if (value !== CUSTOM_PRICE) onChoose(value === 'null' ? null : Number(value)); }}
        options={[
          ...(candidates.length ? candidates.map((amount) => ({ value: String(amount), label: formatMoney(amount, currency) })) : [{ value: 'null', label: 'No price recorded' }]),
          { value: CUSTOM_PRICE, label: 'Another price' },
        ]} />
      {mode === CUSTOM_PRICE ? (
        <form className="mt-1 flex items-start gap-2" onSubmit={(event) => { event.preventDefault(); apply(); }}>
          <TextInput value={custom} onChange={(event) => setCustom(event.target.value)} inputMode="decimal" autoComplete="off" aria-label={`${BASIS_LABEL[basis]} in ${currency}`} aria-invalid={error ? true : undefined} aria-describedby={error ? 'simulation-price-error' : undefined} placeholder={`0.00 ${currency}`} className="min-w-0 flex-1" />
          <Button type="submit" tone="secondary" disabled={disabled || !custom.trim()}>Apply</Button>
        </form>
      ) : null}
      <ErrorText id="simulation-price-error">{error}</ErrorText>
    </div>
  );
}

/** Quantities for the Custom profile, starting from Expected usage. Blank keeps the expected quantity. */
function CustomQuantities({ simulation, values, disabled, onApply }: { simulation: PackageSimulation; values: Record<string, number>; disabled: boolean; onApply: (quantities: Record<string, number>) => void }) {
  const expected = simulation.sensitivity.find((item) => item.profile === 'expected') ?? simulation.result;
  const meters = expected.meters.filter((meter) => meter.kind !== 'standing');
  const [draft, setDraft] = useState<Record<string, string>>(() => Object.fromEntries(meters.map((meter) => [meter.allowanceKey, quantityToInput(values[meter.allowanceKey] ?? meter.expectedQuantity, meter.unit)])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  if (!meters.length) return <Hint>No usage allowances in this package.</Hint>;
  const apply = () => {
    const parsed = parseCustomQuantities(draft);
    setErrors(parsed.errors);
    if (Object.keys(parsed.errors).length) return;
    const unit = new Map(meters.map((meter) => [meter.allowanceKey, meter.unit]));
    onApply(Object.fromEntries(Object.entries(parsed.quantities).map(([key, value]) => [key, quantityFromInput(value, unit.get(key) ?? '')])));
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); apply(); }}>
      {meters.map((meter) => (
        <FormField key={meter.allowanceKey} id={`custom-${meter.allowanceKey}`} label={`${meter.label} (${inputUnit(meter.unit)})`} hint={`Included ${formatQuantity(meter.allowance, meter.unit)}`} error={errors[meter.allowanceKey]}>
          {(field) => <TextInput {...field} inputMode="decimal" value={draft[meter.allowanceKey] ?? ''} onChange={(event) => setDraft((current) => ({ ...current, [meter.allowanceKey]: event.target.value }))} />}
        </FormField>
      ))}
      <Button type="submit" tone="secondary" className="w-fit" disabled={disabled}>Apply quantities</Button>
    </form>
  );
}
