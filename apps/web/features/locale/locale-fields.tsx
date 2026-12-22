'use client';

import { FieldLabel, Hint, TextInput } from '@/components/controls/inputs';
import { useMemo, useSyncExternalStore } from 'react';
import { SelectField } from '@/components/controls/select-field';

/** Never changes after mount, so there is nothing to subscribe to — only the two snapshots
 * (server always false, client always true) matter. React's own escape hatch for a value that
 * is correctly different between the server render and the client one, without the effect/
 * setState round trip `react-hooks/set-state-in-effect` refuses. */
function useIsClient(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
}

/**
 * Where a business is, and what it trades in.
 *
 * Both lists come from **ICU at runtime**, never from a table in this repository. That is not
 * laziness: a currency list checked into the application would be a second, staler answer to
 * a question the platform already has a source for, and a country-to-currency map would be
 * the platform deciding what a business trades in — which `docs/product.md` forbids outright
 * ("Currency is per-tenant configuration and is never assumed").
 *
 * So the timezone is offered with the reader's own zone preselected, because where you are is
 * something the browser genuinely knows. The currency is offered with **nothing** preselected,
 * because no API knows what a business sells in and guessing from a country is exactly the
 * assumption being avoided — a Dutch company invoicing in dollars is ordinary.
 *
 * Where `Intl.supportedValuesOf` is missing, both degrade to a plain text input rather than to
 * an invented shortlist. An empty box asks the operator a question; a wrong shortlist answers
 * it for them.
 */

function supported(key: 'timeZone' | 'currency'): string[] | null {
  try {
    const values = (
      Intl as unknown as { supportedValuesOf?: (k: string) => string[] }
    ).supportedValuesOf?.(key);
    return values && values.length > 0 ? values : null;
  } catch {
    return null;
  }
}

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function TimeZoneField({
  defaultValue,
  label = 'Time zone',
}: {
  defaultValue?: string;
  label?: string;
}) {
  const mounted = useIsClient();
  const zones = useMemo(() => mounted ? supported('timeZone') : null, [mounted]);
  const current = defaultValue ?? (mounted ? browserTimeZone() : 'UTC');

  return (
    <div className="flex flex-1 flex-col gap-1">
      <FieldLabel htmlFor="timezone">
        {label}
      </FieldLabel>
      {!mounted ? (
        // Before the page is interactive the same select is drawn, disabled, so nothing typed or chosen is lost when it hydrates.
        <SelectField id="timezone" name="timezone" disabled defaultValue={current} options={[{ value: current, label: current.replace(/_/g, ' ') }]} />
      ) : zones ? (
        <SelectField id="timezone" name="timezone" defaultValue={current} options={[...(!zones.includes(current) ? [{ value: current, label: current.replace(/_/g, ' ') }] : []), ...zones.map((zone) => ({ value: zone, label: zone.replace(/_/g, ' ') }))]} />
      ) : (
        <TextInput
          id="timezone"
          name="timezone"
          type="text"
          required
          defaultValue={current}
          placeholder="Europe/Amsterdam"
        />
      )}
      <Hint weight="subtle" className="text-xs">
        Used to display schedules, bookings, and other local times.
      </Hint>
    </div>
  );
}

export function CurrencyField({
  id = 'currency',
  defaultValue,
  label = 'Currency',
  value,
  onChange,
  hint = 'Used for new prices and amounts. Existing amounts keep the currency recorded with them.',
}: {
  id?: string;
  defaultValue?: string;
  label?: string;
  value?: string;
  onChange?: (value: string) => void;
  hint?: string;
}) {
  const mounted = useIsClient();
  const codes = useMemo(() => mounted ? supported('currency') : null, [mounted]);
  const current = value ?? defaultValue;
  const control = value === undefined ? { defaultValue: defaultValue ?? '' } : { value };

  // Names, not just the list, are ICU output — and ICU's own CLDR data genuinely differs
  // between Node's build (server render) and a browser's (hydration) for at least some
  // currencies ("BYN" alone renders "Belarusian Rouble" server-side and "Belarusian Ruble" in
  // Chromium on some paired versions), which React reports as a hydration mismatch and then
  // discards and re-renders the whole tree. Currency codes and timezone aliases can also change
  // between ICU versions. The first render draws the same control on both sides; catalogue
  // choices and their names are offered after hydration, in the same disabled select until then. Saved values absent from the current
  // catalogue remain explicit options rather than silently selecting the first alternative.
  const names = useMemo(() => {
    if (!mounted) return null;
    try {
      return new Intl.DisplayNames(undefined, { type: 'currency' });
    } catch {
      return null;
    }
  }, [mounted]);

  return (
    <div className="flex flex-1 flex-col gap-1">
      <FieldLabel htmlFor={id}>
        {label}
      </FieldLabel>
      {!mounted ? (
        // Before the page is interactive the same select is drawn, disabled and holding only the current code, so
        // nothing typed or chosen is lost when it hydrates and a control is never replaced under the pointer.
        <SelectField id={id} name="currency" required disabled {...control} options={current ? [{ value: current, label: current }] : [{ value: '', label: 'Choose a currency', disabled: true }]} />
      ) : codes ? (
        <SelectField id={id} name="currency" required {...control} onValueChange={(next) => onChange?.(next)} options={[...(current && !codes.includes(current) ? [{ value: current, label: current }] : []), ...(current ? [] : [{ value: '', label: 'Choose a currency', disabled: true }]), ...codes.map((code) => { const name = names?.of(code); return { value: code, label: name && name !== code ? `${code} — ${name}` : code }; })]} />
      ) : (
        <TextInput
          id={id}
          name="currency"
          type="text"
          required
          maxLength={3}
          minLength={3}
          {...control}
          onChange={e => onChange?.(e.target.value.toUpperCase())}
          placeholder="EUR"
          className="uppercase"
        />
      )}
      {hint ? (
        <Hint weight="subtle" className="text-xs">
          {hint}
        </Hint>
      ) : null}
    </div>
  );
}
