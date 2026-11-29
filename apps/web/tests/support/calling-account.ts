import type { SupabaseClient } from '@supabase/supabase-js';
import {
  beginProviderBinding,
  recordProviderResource,
  setProviderBindingStatus,
  setProviderResourceStatus,
  storeProviderSecret,
} from '@/lib/domain/providers/bindings';

/**
 * A complete, active calling account for one business, recorded through the staff doors
 * provisioning uses: the subaccount and its signing secret, a key and its secret, an application.
 * The database refuses `active` for anything less, so a fixture that needs a business able to call
 * builds the whole account. Identifiers are derived from `accountSid`, so calling it again for the
 * same business records nothing new.
 */
const inFlight = new Map<string, Promise<void>>();

export function activateCallingAccount(
  staff: SupabaseClient,
  input: { organizationId: string; accountSid: string },
): Promise<void> {
  // One business at a time, as provisioning's own claim guarantees: fixtures that seed several
  // numbers at once would otherwise store the same secret twice side by side.
  const previous = inFlight.get(input.organizationId) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => activate(staff, input));
  inFlight.set(input.organizationId, next);
  return next;
}

async function activate(staff: SupabaseClient, input: { organizationId: string; accountSid: string }): Promise<void> {
  const { organizationId, accountSid } = input;
  const tail = accountSid.slice(2);
  await beginProviderBinding(staff, { organizationId, providerKey: 'twilio' });

  for (const [resourceType, externalId, secret] of [
    ['twilio_subaccount', accountSid, `signs-${accountSid}`],
    ['twilio_api_key', `SK${tail}`, `key-${accountSid}`],
    ['twilio_twiml_app', `AP${tail}`, null],
  ] as const) {
    const resourceId = await recordProviderResource(staff, {
      organizationId,
      providerKey: 'twilio',
      resourceType,
      externalId,
      status: secret ? 'pending' : 'active',
    });
    if (secret) {
      await storeProviderSecret(staff, { organizationId, resourceId, secret });
      await setProviderResourceStatus(staff, { organizationId, resourceId, status: 'active' });
    }
  }

  await setProviderBindingStatus(staff, { organizationId, providerKey: 'twilio', status: 'active', externalAccountId: accountSid });
}
