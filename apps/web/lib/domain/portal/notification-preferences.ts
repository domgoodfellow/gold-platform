import type { Db } from '@/lib/db/types';

/**
 * A Portal customer's own notification preferences. Each call runs as the Portal session; the
 * database functions bind it to that customer, so nothing here names an organization.
 */

/** Starts email verification for the chosen purposes; returns the challenge id. */
export function proposeNotificationRecipient(db: Db, email: string, purposes: string[]) {
  return db.rpc('propose_notification_recipient', { p_email_address: email, p_purposes: purposes });
}

/** Confirms the emailed code for a challenge. */
export function confirmNotificationRecipient(db: Db, challengeId: string, code: string) {
  return db.rpc('confirm_notification_recipient', { p_challenge_id: challengeId, p_code: code });
}

/** Turns email notifications off; Portal access is unchanged. */
export function withdrawNotificationConsent(db: Db) {
  return db.rpc('withdraw_notification_consent');
}
