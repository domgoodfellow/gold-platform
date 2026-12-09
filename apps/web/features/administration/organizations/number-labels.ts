import type { NumberType } from '@/lib/adapters/telephony';
import type { SelectOption } from '@/components/controls/select-field';

export const NUMBER_TYPE_LABEL: Record<NumberType, string> = { local: 'Local', toll_free: 'Toll-free', mobile: 'Mobile' };

/** The countries offered first. What Twilio sells in each is read from Twilio. */
export const COUNTRIES: readonly SelectOption[] = [
  { value: 'CA', label: 'Canada' },
  { value: 'US', label: 'United States' },
  { value: 'GB', label: 'United Kingdom' },
  { value: 'AU', label: 'Australia' },
  { value: 'IE', label: 'Ireland' },
  { value: 'NZ', label: 'New Zealand' },
];

export const countryName = (code: string) => COUNTRIES.find((country) => country.value === code)?.label ?? code;
