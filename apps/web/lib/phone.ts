import { parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js/max';
import { DomainError } from '@/lib/domain/errors';

/** Explicit dialing default, independent of currency, locale and display formatting. */
export const DEFAULT_DIALING_COUNTRY: CountryCode = 'CA';
export const PHONE_INPUT_ERROR = 'Enter a valid phone number. Domestic numbers use Canada (+1); for another country include + and its country code. Extensions must be dialed separately.';

/** Parse the whole input; never extract a number from prose or discard an extension. */
export function normalizePhoneNumber(input: string, defaultCountry: CountryCode = DEFAULT_DIALING_COUNTRY): string | null {
  const phone = parsePhoneNumberFromString(input.trim(), { defaultCountry, extract: false });
  return phone && !phone.ext && phone.isValid() ? phone.number : null;
}

/** Server commands repeat the same validation before persistence or carrier/API requests. */
export function requirePhoneNumber(input: string): string {
  const number = normalizePhoneNumber(input);
  if (!number) throw new DomainError(PHONE_INPUT_ERROR, 'phone.invalid');
  return number;
}
