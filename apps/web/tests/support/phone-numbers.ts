import { randomInt } from 'node:crypto';
import { normalizePhoneNumber } from '@/lib/phone';

/**
 * A random Toronto number the application accepts. Not every seven digits after 416 is a number: an
 * exchange beginning 0 or 1, or an N11 code, is refused by the same validator the commands use
 * (`lib/phone.ts`), so a fixture draws until that validator accepts what it drew rather than failing
 * about one run in nine.
 */
export function freshTorontoNumber(): string {
  for (;;) {
    const candidate = `+1416${randomInt(2_000_000, 10_000_000)}`;
    if (normalizePhoneNumber(candidate) === candidate) return candidate;
  }
}
