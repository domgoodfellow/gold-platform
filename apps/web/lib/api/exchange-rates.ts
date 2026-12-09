import { callDomainCommand } from '@/lib/api/client';
import type { PublishedRate } from '@/lib/domain/currency/exchange-rates';

export type RateAnswer = { rate: PublishedRate | null; reason: 'not_published' | 'unavailable' | null; refreshError: string | null };

/**
 * The current published rate between two currencies, from `apps/api`, which proves the caller is
 * GildOps' staff, answers the recorded Bank of Canada rate and asks the Bank again when it is due.
 * A failure to reach `apps/api` is an unavailable rate, never a guessed one.
 */
export async function publishedRate(input: { token: string; base: string; quote: string }): Promise<RateAnswer> {
  try {
    const found = await callDomainCommand<{
      rate: { base: string; quote: string; rate: string; observed_on: string; source: string; imported_at: string } | null;
      reason: 'not_published' | 'unavailable' | null;
      refresh_error: string | null;
    }>('/exchange-rates', { token: input.token, body: { base: input.base, quote: input.quote }, timeoutMs: 8_000 });
    return {
      rate: found.rate
        ? { base: found.rate.base, quote: found.rate.quote, rate: found.rate.rate, observedOn: found.rate.observed_on, source: found.rate.source, importedAt: found.rate.imported_at }
        : null,
      reason: found.reason,
      refreshError: found.refresh_error,
    };
  } catch (cause) {
    return { rate: null, reason: 'unavailable', refreshError: cause instanceof Error ? cause.message : 'Exchange rates could not be reached.' };
  }
}
