import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';
import { requireAccessToken } from '@/lib/api/client';
import {
  TELEPHONY_RESOURCE_TYPES,
  TELEPHONY_SIGNING_SECRET_WITHHELD,
  callbackBase,
  telephonyAccountOperations,
  telephonyProviderKey,
  telephonyProvisioner,
  telephonySubaccountName,
  type TelephonyProvisioner,
} from '@/lib/adapters/telephony';
import { getDefaultProviderAccount, getProviderAccount, listProviderOrganizationStandings } from './accounts';
import {
  claimProviderProvisioning,
  listProviderResources,
  recordProviderResource,
  setProviderBindingStatus,
  setProviderResourceStatus,
  storeProviderSecret,
  type ProviderResource,
} from './bindings';

/**
 * Standing up one organization's own scope inside this deployment's telephony capability — a
 * subaccount and the secret its reports are signed with, a key and an application, in that order
 * (the telephony-identity design, section 4).
 *
 * **What exists at the carrier is recorded before anything else is attempted.** Creating a
 * subaccount and obtaining its signing secret are separate facts: the carrier may create the
 * scope and withhold the secret from GOLD's credential. The subaccount is recorded `pending` the
 * moment it exists, and becomes `active` only once its secret is kept. A key is the same.
 *
 * **A retry resumes, and never makes a second subaccount.** Each attempt claims the binding for
 * itself (`claimProviderProvisioning`), so two attempts never run side by side. A subaccount this
 * organization has not recorded is looked for at the carrier by the name GOLD gives it; exactly
 * one active candidate the parent owns is recovered, more than one is refused and reported, and
 * only when there is none is a new one created.
 *
 * **Active means complete.** The binding is marked active last, and the database refuses it unless
 * every part a call needs is recorded with its secret. A failure is the binding's own `status` and
 * `last_error`, recorded before the caller sees the exception; success clears the last error.
 *
 * **Which vendor this is stays `lib/adapters/telephony/registry.ts`'s own subject.**
 */
/**
 * Recorded as the binding's failure when several open subaccounts carry the organization's name.
 * Short on purpose: which ones they are, and what each holds, is read live where they are resolved.
 */
export const SEVERAL_CANDIDATES = 'Several subaccounts carry this organization’s name. Choose the one to keep.';

export async function provisionTelephonySubaccount(
  db: Db,
  input: { organizationId: string; providerAccountId?: string; retainSubaccountSid?: string },
): Promise<{ subaccountSid: string; twimlAppSid: string }> {
  const { organizationId } = input;
  const providerKey = telephonyProviderKey();

  // **Whose account this binding lives under is decided once and then kept.** A binding that
  // already exists keeps the account it began under; only a first provisioning chooses: the
  // account named, else the provider's default, else the deployment bootstrap credential.
  const [standing] = await listProviderOrganizationStandings(db, { providerKey, organizationId });
  const accountId = standing?.bindingId
    ? standing.providerAccountId
    : (input.providerAccountId ?? (await getDefaultProviderAccount(db, providerKey))?.id ?? null);

  let signingSecretsReadable: boolean | null = true;
  if (accountId) {
    const account = await getProviderAccount(db, accountId);
    if (!account || account.providerKey !== providerKey || account.status !== 'active') {
      throw new DomainError('That provider account is not active.', 'providers.account_inactive');
    }
    if (account.verificationState !== 'verified') {
      throw new DomainError('Verify the provider account before provisioning under it.', 'providers.account_unverified');
    }
    // Recorded by the carrier's own answer at verification; unknown for an account verified
    // before the question was asked, which is then found out by trying.
    const readable = account.metadata?.signing_secrets_readable;
    signingSecretsReadable = typeof readable === 'boolean' ? readable : null;
  }

  // Refused here, before anything changes, when another attempt holds the claim.
  await claimProviderProvisioning(db, {
    organizationId,
    providerKey,
    providerAccountId: standing?.bindingId ? undefined : (accountId ?? undefined),
  });

  const fail = async (message: string): Promise<never> => {
    try {
      await setProviderBindingStatus(db, { organizationId, providerKey, status: 'failed', error: message });
    } catch {
      // The original failure is the one worth reporting; the claim lapses on its own.
    }
    throw new DomainError(`Telephony provisioning failed: ${message}`, 'providers.telephony_provisioning_failed');
  };

  try {
    const provisioner = accountId
      ? (await telephonyAccountOperations({ token: await requireAccessToken(db), accountId })).provisioner
      : await telephonyProvisioner();
    const voiceUrl = callbackBase();

    if (!provisioner) return await fail('This deployment has no telephony master credential configured.');
    if (!voiceUrl) return await fail('This deployment has no telephony callback address configured.');

    return await runTelephonyProvisioning({
      provisioner,
      friendlyName: telephonySubaccountName(organizationId),
      voiceUrl: `${voiceUrl}/voice/outbound`,
      signingSecretsReadable,
      retainSubaccountSid: input.retainSubaccountSid,
      store: {
        resources: () => listProviderResources(db, { organizationId, providerKey }),
        record: (resourceType, externalId, status, config) =>
          recordProviderResource(db, { organizationId, providerKey, resourceType, externalId, status, config }),
        setResourceStatus: (resourceId, status, error) =>
          setProviderResourceStatus(db, { organizationId, resourceId, status, error }),
        storeSecret: (resourceId, secret) => storeProviderSecret(db, { organizationId, resourceId, secret }),
        setBinding: (status, externalAccountId) =>
          setProviderBindingStatus(db, { organizationId, providerKey, status, externalAccountId }),
      },
    });
  } catch (cause) {
    if (cause instanceof DomainError && cause.code === 'providers.telephony_provisioning_failed') throw cause;
    return fail(cause instanceof Error ? cause.message : String(cause));
  }
}

/** The writes provisioning makes, as one organization's binding sees them. */
export type ProvisioningStore = {
  resources(): Promise<ProviderResource[]>;
  record(
    resourceType: string,
    externalId: string,
    status: ProviderResource['status'],
    config?: Record<string, unknown>,
  ): Promise<string>;
  setResourceStatus(resourceId: string, status: ProviderResource['status'], error?: string | null): Promise<void>;
  storeSecret(resourceId: string, secret: string): Promise<void>;
  setBinding(status: 'provisioning' | 'active', externalAccountId: string): Promise<void>;
};

/**
 * The steps themselves, with the store and the carrier passed in, so every partial failure is a
 * plain test. Throws an `Error` whose message is safe to record and show: identifiers, never a
 * secret. The caller records it as the binding's failure.
 */
export async function runTelephonyProvisioning(input: {
  provisioner: TelephonyProvisioner;
  store: ProvisioningStore;
  friendlyName: string;
  voiceUrl: string;
  /** `false` when verification found this credential is never shown signing secrets. */
  signingSecretsReadable: boolean | null;
  /** The one subaccount an operator chose to keep when several carry this organization's name. */
  retainSubaccountSid?: string;
}): Promise<{ subaccountSid: string; twimlAppSid: string }> {
  const { provisioner, store, friendlyName } = input;
  const existing = await store.resources();
  const ofType = (type: string) => existing.filter((resource) => resource.resourceType === type);

  // --- The subaccount, recorded before anything else can fail -----------------------------------
  const subaccounts = ofType(TELEPHONY_RESOURCE_TYPES.subaccount);
  const live = subaccounts.filter((resource) => resource.status !== 'disabled');
  if (live.length > 1) {
    throw new Error(`This organization records ${live.length} subaccounts (${live.map((row) => row.externalId).join(', ')}). Disable the wrong one, then retry.`);
  }

  let subaccount: { id: string; sid: string; status: ProviderResource['status'] };
  let createdSecret: string | null = null;

  if (live[0]) {
    subaccount = { id: live[0].id, sid: live[0].externalId, status: live[0].status };
  } else {
    const open = (await provisioner.findSubaccounts({ friendlyName })).filter(
      (candidate) => candidate.friendlyName === friendlyName && candidate.status !== 'closed',
    );
    // With several, only the one an operator chose is a candidate; the rest are left for them.
    const candidates = input.retainSubaccountSid
      ? open.filter((candidate) => candidate.sid === input.retainSubaccountSid)
      : open;

    if (input.retainSubaccountSid && candidates.length === 0) {
      throw new Error('The subaccount chosen to keep is no longer open beneath this account. Review the subaccounts again.');
    }
    if (candidates.length > 1) throw new Error(SEVERAL_CANDIDATES);

    if (candidates.length === 1) {
      // Recovery: one subaccount the parent owns, carrying this organization's name, recorded by
      // no one. A disabled record of it here is an operator's decision and is not undone.
      const [found] = candidates;
      if (subaccounts.some((resource) => resource.externalId === found.sid)) {
        throw new Error(`Subaccount ${found.sid} is disabled for this organization. Re-enable it or close it at the carrier, then retry.`);
      }
      if (found.status !== 'active') {
        throw new Error(`Subaccount ${found.sid} is ${found.status ?? 'in an unknown state'} at the carrier. Reactivate it, then retry.`);
      }
      const id = await store.record(TELEPHONY_RESOURCE_TYPES.subaccount, found.sid, 'pending', {
        recovered: true,
        ...(input.retainSubaccountSid ? { chosen: true } : {}),
      });
      subaccount = { id, sid: found.sid, status: 'pending' };
    } else {
      if (input.signingSecretsReadable === false) throw new Error(TELEPHONY_SIGNING_SECRET_WITHHELD);
      const created = await provisioner.createSubaccount({ friendlyName });
      let id: string;
      try {
        id = await store.record(TELEPHONY_RESOURCE_TYPES.subaccount, created.sid, 'pending');
      } catch (cause) {
        const reason = cause instanceof Error ? cause.message : String(cause);
        throw new Error(`Subaccount ${created.sid} was created but could not be recorded (${reason}). Retrying recovers it.`);
      }
      subaccount = { id, sid: created.sid, status: 'pending' };
      createdSecret = created.signingSecret;
    }
  }

  // Every later call addresses this id; the binding names it from here on, whatever fails next.
  await store.setBinding('provisioning', subaccount.sid);

  if (subaccount.status !== 'active') {
    const secret = createdSecret ?? (await provisioner.subaccountSigningSecret({ subaccountSid: subaccount.sid }));
    await store.storeSecret(subaccount.id, secret);
    await store.setResourceStatus(subaccount.id, 'active');
  }

  // --- The key a call and a browser telephone authenticate with ---------------------------------
  const keys = ofType(TELEPHONY_RESOURCE_TYPES.apiKey);
  if (!keys.some((key) => key.status === 'active')) {
    // A key recorded without its secret can never be used: the carrier shows a secret once.
    for (const stale of keys.filter((key) => key.status === 'pending')) {
      await store.setResourceStatus(stale.id, 'disabled', 'Its secret was never kept.');
    }
    const created = await provisioner.createApiKey({ subaccountSid: subaccount.sid, friendlyName });
    const id = await store.record(TELEPHONY_RESOURCE_TYPES.apiKey, created.sid, 'pending');
    await store.storeSecret(id, created.secret);
    await store.setResourceStatus(id, 'active');
  }

  // --- The application a browser's outgoing call is pointed at ----------------------------------
  let twimlAppSid = ofType(TELEPHONY_RESOURCE_TYPES.twimlApp).find((app) => app.status === 'active')?.externalId;
  if (!twimlAppSid) {
    const created = await provisioner.createTwimlApp({ subaccountSid: subaccount.sid, friendlyName, voiceUrl: input.voiceUrl });
    await store.record(TELEPHONY_RESOURCE_TYPES.twimlApp, created.sid, 'active');
    twimlAppSid = created.sid;
  }

  await store.setBinding('active', subaccount.sid);
  return { subaccountSid: subaccount.sid, twimlAppSid };
}
