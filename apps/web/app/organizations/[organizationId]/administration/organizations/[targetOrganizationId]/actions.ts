'use server';

import { redirect } from 'next/navigation';
import { getDb } from '@/lib/db/server';
import { bootstrapOperatingOrganization } from '@/lib/domain/platform/operating-organization';
import { requirePlatformCapability, revalidatePlatform } from '@/lib/route/platform';
import { setProviderResourceStatus } from '@/lib/domain/providers/bindings';
import { provisionTelephonySubaccount } from '@/lib/domain/providers/twilio-provisioning';
import { endSupportSession, startSupportSession } from '@/lib/domain/platform/support';
import { saveBusinessAsTemplate } from '@/lib/domain/configuration/proposals';
import type { NumberCommandState, NumberSearchState, ProvisionTwilioState, SetResourceStatusState, SupportSessionState, SaveTemplateState } from './action-states';
import { configureNumberCallbacks, purchaseNumber, registerNumber, releaseNumber, searchNumbers } from '@/lib/domain/providers/telephony-management';


/**
 * Administration's writes onto one business: provider resources, support sessions, designating
 * GildOps' own organization and saving a setup as a template. Its subscription, prices and terms
 * are GildOps' Finance (`finance/subscriptions/actions.ts`), never written from here. Each write
 * is checked by the database function behind it; template saving also proves `platform.catalogue`
 * here, from the caller's own operating-organization membership rather than a form field.
 */
async function attempt<T extends { error: string | null }>(operation: () => Promise<void>, success: Omit<T, 'error'>, failure: Omit<T, 'error'>): Promise<T> {
  try {
    await operation();
    return { ...success, error: null } as T;
  } catch (error) {
    return { ...failure, error: error instanceof Error ? error.message : 'Unable to record change.' } as T;
  } finally {
    // A failed write can still have changed what the page shows (a provisioning failure is the
    // binding's own status and error), so the page is re-read either way.
    revalidatePlatform();
  }
}

export async function provisionTwilioAction(_: ProvisionTwilioState, f: FormData): Promise<ProvisionTwilioState> {
  const id = String(f.get('organizationId') ?? '');
  return attempt<ProvisionTwilioState>(async () => {
    await requirePlatformCapability('platform.providers');
    const db = await getDb();
    await provisionTelephonySubaccount(db, { organizationId: id, providerAccountId: String(f.get('providerAccountId') ?? '') || undefined });
  }, { provisioned: true }, { provisioned: false });
}
export async function setResourceStatusAction(_: SetResourceStatusState, f: FormData): Promise<SetResourceStatusState> { const id = String(f.get('organizationId') ?? ''); return attempt<SetResourceStatusState>(async () => { await requirePlatformCapability('platform.providers'); const db = await getDb(); await setProviderResourceStatus(db, { organizationId: id, resourceId: String(f.get('resourceId') ?? ''), status: String(f.get('status') ?? '') as 'pending', error: null }); }, { recorded: true }, { recorded: false }); }
export async function startSupportSessionAction(_: SupportSessionState, f: FormData) { const id = String(f.get('organizationId') ?? ''); return attempt(async () => { await requirePlatformCapability('platform.organizations'); const db = await getDb(); await startSupportSession(db, { organizationId: id, reason: String(f.get('reason') ?? '') || undefined }); }, {}, {}); }
export async function endSupportSessionAction(_: SupportSessionState, f: FormData) { return attempt(async () => { await requirePlatformCapability('platform.organizations'); const db = await getDb(); await endSupportSession(db, { id: String(f.get('sessionId') ?? '') }); }, {}, {}); }

/** Explicit operator bootstrap: membership + no current plan + no designated operating organization. */
export async function initializeGoldWorkspaceAction(organizationId: string) {
  const db = await getDb();
  await bootstrapOperatingOrganization(db, { organizationId });
  redirect(`/organizations/${organizationId}`);
}

/** Save this business's setup as an unpublished starting template. `platform.catalogue` on the server, and again in the table's own policy. */
export async function saveAsTemplateAction(_: SaveTemplateState, f: FormData): Promise<SaveTemplateState> {
  const name = String(f.get('name') ?? '').trim();
  return attempt<SaveTemplateState>(async () => {
    await requirePlatformCapability('platform.catalogue');
    const db = await getDb();
    await saveBusinessAsTemplate(db, {
      organizationId: String(f.get('organizationId') ?? ''), name,
      description: String(f.get('description') ?? ''), category: String(f.get('category') ?? ''),
    });
  }, { saved: name }, { saved: null });
}

/**
 * Numbers in a business's calling account. Each proves `platform.providers` here, and again where
 * the carrier is reached; purchase re-reads the price the operator confirmed before buying.
 */
async function numberCommand(run: () => Promise<string>): Promise<NumberCommandState> {
  try {
    await requirePlatformCapability('platform.providers');
    return { error: null, done: await run() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'That could not be completed.', done: null };
  } finally {
    revalidatePlatform();
  }
}

const NUMBER_TYPES = ['local', 'mobile', 'toll_free'] as const;
type NumberType = (typeof NUMBER_TYPES)[number];
const numberType = (value: FormDataEntryValue | null): NumberType => (NUMBER_TYPES.includes(String(value) as NumberType) ? (String(value) as NumberType) : 'local');

export async function searchNumbersAction(_: NumberSearchState, f: FormData): Promise<NumberSearchState> {
  const query = { country: String(f.get('country') ?? '').trim().toUpperCase(), numberType: numberType(f.get('numberType')) };
  try {
    await requirePlatformCapability('platform.providers');
    const found = await searchNumbers(await getDb(), {
      organizationId: String(f.get('organizationId') ?? ''),
      ...query,
      areaCode: String(f.get('areaCode') ?? '').trim() || undefined,
      contains: String(f.get('contains') ?? '').trim() || undefined,
      voice: f.get('voice') === 'on',
      sms: f.get('sms') === 'on',
    });
    return { error: null, query, numbers: found.numbers, quote: found.quote };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'The carrier could not be searched.', query, numbers: [], quote: null };
  }
}

export async function purchaseNumberAction(_: NumberCommandState, f: FormData): Promise<NumberCommandState> {
  return numberCommand(async () => {
    const bought = await purchaseNumber(await getDb(), {
      organizationId: String(f.get('organizationId') ?? ''),
      e164: String(f.get('e164') ?? ''),
      country: String(f.get('country') ?? ''),
      numberType: numberType(f.get('numberType')),
      confirmedMonthly: String(f.get('monthly') ?? ''),
      confirmedCurrency: String(f.get('currency') ?? ''),
    });
    return bought.ready ? `${bought.e164} bought and ready.` : `${bought.e164} bought; its callbacks still need setting.`;
  });
}

export async function registerNumberAction(_: NumberCommandState, f: FormData): Promise<NumberCommandState> {
  return numberCommand(async () => {
    const found = await registerNumber(await getDb(), { organizationId: String(f.get('organizationId') ?? ''), numberSid: String(f.get('numberSid') ?? '') });
    return found.ready ? `${found.e164} registered.` : `${found.e164} registered; set its callbacks next.`;
  });
}

export async function configureNumberAction(_: NumberCommandState, f: FormData): Promise<NumberCommandState> {
  return numberCommand(async () => {
    const result = await configureNumberCallbacks(await getDb(), { organizationId: String(f.get('organizationId') ?? ''), numberSid: String(f.get('numberSid') ?? '') });
    return result.ready ? 'Callbacks set.' : 'The carrier did not keep the callbacks.';
  });
}

export async function releaseNumberAction(_: NumberCommandState, f: FormData): Promise<NumberCommandState> {
  return numberCommand(async () => {
    const released = await releaseNumber(await getDb(), { organizationId: String(f.get('organizationId') ?? ''), numberSid: String(f.get('numberSid') ?? '') });
    return `${released.e164} released.`;
  });
}
