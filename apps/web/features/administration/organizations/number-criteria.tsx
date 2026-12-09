'use client';

import Form from 'next/form';
import { usePathname, useRouter } from 'next/navigation';
import { useId, useMemo, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { CheckboxField } from '@/components/controls/checkbox-field';
import { FormActions, FormField } from '@/components/controls/form';
import { Hint, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import type { NumberType } from '@/lib/adapters/telephony';
import {
  PROVINCES,
  areaCodesFor,
  regionById,
  regionsIn,
  type ProvinceCode,
} from '@/lib/domain/communications/canadian-numbering';
import { NUMBER_TYPES, type AcquisitionCriteria, type CriteriaProblem } from '@/lib/domain/providers/number-search';
import { COUNTRIES, NUMBER_TYPE_LABEL } from './number-labels';

function SearchButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="small" loading={pending} disabled={pending}>
      {pending ? 'Searching…' : 'Search'}
    </Button>
  );
}

/**
 * Where the number should be, then what kind, then any finer criteria. A GET form: what is asked
 * is the page's address, so it survives an empty answer, a refusal, a retry and a reload exactly as
 * submitted. Changing country starts over, because what the carrier offers depends on it.
 */
export function NumberCriteriaForm({
  criteria,
  offeredTypes,
  problems,
  today,
}: {
  criteria: AcquisitionCriteria;
  /** What the carrier offers in this country; null when it could not be asked. */
  offeredTypes: NumberType[] | null;
  problems: CriteriaProblem[];
  today: string;
}) {
  const id = useId().replace(/:/g, '');
  const pathname = usePathname();
  const router = useRouter();
  const [numberType, setNumberType] = useState<NumberType>(criteria.numberType);
  const [province, setProvince] = useState<string>(criteria.province ?? '');
  const [region, setRegion] = useState<string>(criteria.region ?? '');
  const [code, setCode] = useState<string>(criteria.areaCode ?? '');
  const error = (field: keyof AcquisitionCriteria) => problems.find((problem) => problem.field === field)?.message;

  const canada = criteria.country === 'CA';
  const geographic = canada && numberType === 'local';
  const types = (offeredTypes ?? NUMBER_TYPES).filter((type) => NUMBER_TYPES.includes(type));
  const typeOptions = (types.includes(numberType) ? types : [...types, numberType]).map((type) => ({ value: type, label: NUMBER_TYPE_LABEL[type] }));

  const regions = useMemo(() => (province ? regionsIn(province as ProvinceCode) : []), [province]);
  const chosenRegion = regionById(region);
  const codeOptions = useMemo(() => {
    const serving = chosenRegion ? areaCodesFor(chosenRegion.id, today) : regions.flatMap((item) => areaCodesFor(item.id, today));
    return [...new Map(serving.map((entry) => [entry.code, entry])).values()].map((entry) => ({
      value: entry.code,
      label: chosenRegion && entry.regions.length > 1 ? `${entry.code} · all of ${regionNamesShort(entry.regions)}` : entry.code,
    }));
  }, [chosenRegion, regions, today]);
  const cities = (chosenRegion ? [chosenRegion] : regions).flatMap((item) => item.cities).filter((place) => !province || place.province === province);
  const advancedOpen = Boolean(criteria.postalCode || criteria.nearNumber);

  return (
    <Form action={pathname} className="flex flex-col gap-4" key={JSON.stringify(criteria)}>
      <input type="hidden" name="country" value={criteria.country} />
      <div className="grid gap-3 @min-[40rem]:grid-cols-2 @min-[64rem]:grid-cols-4">
        <FormField id={`country-${id}`} label="Country">
          {(field) => (
            <SelectField
              {...field}
              options={COUNTRIES}
              value={criteria.country}
              onValueChange={(value) => router.push(`${pathname}?country=${encodeURIComponent(value)}`)}
            />
          )}
        </FormField>
        {geographic ? (
          <>
            <FormField id={`province-${id}`} label="Province or territory" optional>
              {(field) => (
                <SelectField
                  {...field}
                  name="province"
                  placeholder="Anywhere in Canada"
                  options={[{ value: '', label: 'Anywhere in Canada' }, ...PROVINCES.map((item) => ({ value: item.code, label: item.name }))]}
                  value={province}
                  onValueChange={(value) => {
                    setProvince(value);
                    setRegion('');
                    setCode('');
                  }}
                />
              )}
            </FormField>
            <FormField id={`region-${id}`} label="Region" optional error={error('region')}>
              {(field) => (
                <SelectField
                  {...field}
                  name="region"
                  placeholder={province ? 'Anywhere in the province' : 'Choose a province first'}
                  disabled={!province}
                  options={[
                    { value: '', label: 'Anywhere in the province' },
                    ...regions.map((item) => ({ value: item.id, label: `${item.name} · ${areaCodesFor(item.id, today).filter((entry) => entry.regions.length === 1).map((entry) => entry.code).join(' ')}` })),
                  ]}
                  value={region}
                  onValueChange={(value) => {
                    setRegion(value);
                    setCode('');
                  }}
                />
              )}
            </FormField>
            <FormField id={`city-${id}`} label="City" optional hint={cities.length ? `For example ${cities.slice(0, 3).map((place) => place.name).join(', ')}` : undefined}>
              {(field) => <TextInput {...field} name="city" defaultValue={criteria.city ?? ''} autoComplete="off" maxLength={64} />}
            </FormField>
          </>
        ) : null}
        {geographic ? (
          <FormField id={`code-${id}`} label="Preferred area code" optional error={error('areaCode')}>
            {(field) => (
              <SelectField
                {...field}
                name="code"
                placeholder={province ? 'Any' : 'Choose a province first'}
                disabled={!province}
                options={[{ value: '', label: 'Any' }, ...codeOptions, ...(code && !codeOptions.some((option) => option.value === code) ? [{ value: code, label: code }] : [])]}
                value={code}
                onValueChange={setCode}
              />
            )}
          </FormField>
        ) : criteria.country === 'US' || (canada && numberType === 'toll_free') ? (
          <FormField id={`code-${id}`} label={numberType === 'toll_free' ? 'Prefix' : 'Area code'} optional error={error('areaCode')}>
            {(field) => <TextInput {...field} name="code" defaultValue={criteria.areaCode ?? ''} inputMode="numeric" maxLength={3} pattern="[0-9]{3}" />}
          </FormField>
        ) : null}
        <FormField id={`type-${id}`} label="Number type" hint={types.includes('mobile') ? 'Mobile is how the carrier classes a number. Every type can call mobile phones.' : undefined}>
          {(field) => <SelectField {...field} name="type" options={typeOptions} value={numberType} onValueChange={(value) => setNumberType(value as NumberType)} />}
        </FormField>
        <FormField id={`digits-${id}`} label="Digits in the number" optional error={error('contains')}>
          {(field) => <TextInput {...field} name="digits" defaultValue={criteria.contains ?? ''} inputMode="numeric" maxLength={10} pattern="[0-9]{2,10}" />}
        </FormField>
      </div>

      <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <legend className="sr-only">Must support</legend>
        <CheckboxField id={`voice-${id}`} name="voice" label="Voice" defaultChecked disabled />
        <CheckboxField id={`sms-${id}`} name="sms" value="1" label="SMS" defaultChecked={criteria.sms} />
      </fieldset>

      {geographic ? (
        <Collapsible defaultOpen={advancedOpen}>
          <CollapsibleTrigger className="group inline-flex items-center gap-1 text-sm text-muted hover:text-foreground">
            More criteria
            <ChevronDown aria-hidden className="size-4 transition-transform group-data-[state=open]:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent forceMount className="mt-3 grid gap-3 data-[state=closed]:hidden @min-[40rem]:grid-cols-2 @min-[64rem]:grid-cols-4">
            <FormField id={`postal-${id}`} label="Postal code" optional>
              {(field) => <TextInput {...field} name="postal" defaultValue={criteria.postalCode ?? ''} maxLength={7} autoComplete="off" />}
            </FormField>
            <FormField id={`near-${id}`} label="Near this number" optional error={error('nearNumber')}>
              {(field) => <TextInput {...field} name="near" defaultValue={criteria.nearNumber ?? ''} inputMode="tel" placeholder="+15145550142" maxLength={16} />}
            </FormField>
          </CollapsibleContent>
        </Collapsible>
      ) : null}

      <FormActions>
        <SearchButton />
        {offeredTypes === null ? <Hint>The carrier’s number types could not be read; every type is listed.</Hint> : null}
      </FormActions>
    </Form>
  );
}

function regionNamesShort(ids: readonly string[]): string {
  const provinces = [...new Set(ids.flatMap((id) => regionById(id)?.provinces ?? []))];
  return provinces.map((code) => PROVINCES.find((item) => item.code === code)?.name ?? code).join(', ');
}
