import type { Db } from '@/lib/db/types';
import {
  closeReviewedDuplicates,
  reviewDuplicateClosures,
  type ClosureResult,
  type DuplicateResolutionInput,
} from '@/lib/domain/providers/telephony-management';
import { provisionTelephonySubaccount } from '@/lib/domain/providers/twilio-provisioning';

/**
 * Keep one of several subaccounts carrying an organization's name, and close the duplicates the
 * operator approved. In this order, so a partial failure never repeats or undoes a completed step:
 * check every duplicate now, record and finish the kept one through provisioning, then close.
 */
export async function resolveDuplicateSubaccounts(
  db: Db,
  input: DuplicateResolutionInput,
): Promise<{ provisioning: { ok: true } | { ok: false; error: string }; closures: ClosureResult[] }> {
  const review = await reviewDuplicateClosures(db, input);
  let provisioning: { ok: true } | { ok: false; error: string } = { ok: true };
  try {
    await provisionTelephonySubaccount(db, {
      organizationId: input.organizationId,
      providerAccountId: review.account.id,
      retainSubaccountSid: input.retainSid,
    });
  } catch (cause) {
    provisioning = { ok: false, error: cause instanceof Error ? cause.message : String(cause) };
  }
  return { provisioning, closures: await closeReviewedDuplicates(db, review, provisioning) };
}
