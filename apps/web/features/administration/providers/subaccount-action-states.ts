import type { ClosureResult } from '@/lib/domain/providers/telephony-management';

export type SubaccountCommandState = { error: string | null; done: string | null };
export const SUBACCOUNT_COMMAND_INITIAL: SubaccountCommandState = { error: null, done: null };

export type ResolveState = {
  error: string | null;
  /** Set once the kept subaccount is recorded; `provisioningError` says if finishing it failed. */
  resolved: boolean;
  provisioningError: string | null;
  closures: ClosureResult[];
};
export const RESOLVE_INITIAL: ResolveState = { error: null, resolved: false, provisioningError: null, closures: [] };
