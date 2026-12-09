import { callDomainCommand } from '@/lib/api/client';
import type {
  AddressRequirement,
  NumberType,
  ProviderAccountVerification,
  RemoteNumber,
  RemoteSubaccount,
  TelephonyAccountOperations,
} from './index';

type AccountRow = { sid: string; friendly_name: string | null; status: string | null; date_created?: string | null; date_updated?: string | null };
type RemoteRows = { subaccounts: AccountRow[] };
type NumberRow = {
  sid: string;
  phone_number: string;
  friendly_name: string | null;
  voice_url: string | null;
  status_callback: string | null;
  capabilities: { voice: boolean; sms: boolean; mms: boolean };
  date_created: string | null;
};

function toAccount(row: AccountRow): RemoteSubaccount {
  return { sid: row.sid, friendlyName: row.friendly_name, status: row.status, createdAt: row.date_created ?? null, updatedAt: row.date_updated ?? null };
}

function toRemote(result: RemoteRows): RemoteSubaccount[] {
  return result.subaccounts.map(toAccount);
}

function toNumber(row: NumberRow): RemoteNumber {
  return {
    sid: row.sid,
    e164: row.phone_number,
    friendlyName: row.friendly_name,
    voiceUrl: row.voice_url,
    statusCallback: row.status_callback,
    capabilities: row.capabilities,
    createdAt: row.date_created,
  };
}

/**
 * Twilio's parent account, addressed through `apps/api`.
 *
 * **No credential is here and none can be.** Every method is one call to `/providers/operate`
 * carrying the operator's own token and an account id; `apps/api` proves the caller is staff,
 * reads the credential from Vault and talks to the carrier. This file only translates between
 * that command's JSON and the capability's types.
 */
export function twilioAccountOperations(input: {
  token: string;
  accountId: string;
}): TelephonyAccountOperations {
  function operate<T>(operation: string, args: Record<string, unknown> = {}): Promise<T> {
    return callDomainCommand<T>('/providers/operate', {
      token: input.token,
      body: { account_id: input.accountId, operation, arguments: args },
    });
  }

  return {
    verify: () => operate<ProviderAccountVerification>('check_verify'),

    async listSubaccounts(): Promise<RemoteSubaccount[]> {
      return toRemote(await operate<RemoteRows>('list_subaccounts'));
    },

    inventory: {
      async inspectSubaccount(args) {
        const found = await operate<{
          subaccount: AccountRow;
          numbers: NumberRow[];
          api_key_count: number;
          application_count: number;
          usage: { amount: string | null; currency: string | null; since: string | null } | null;
        }>('inspect_subaccount', { subaccount_sid: args.subaccountSid });
        return {
          subaccount: toAccount(found.subaccount),
          numbers: found.numbers.map(toNumber),
          apiKeyCount: found.api_key_count,
          applicationCount: found.application_count,
          usage: found.usage,
        };
      },
      async updateSubaccount(args) {
        return toAccount(
          await operate<AccountRow>('update_subaccount', {
            subaccount_sid: args.subaccountSid,
            ...(args.friendlyName !== undefined ? { friendly_name: args.friendlyName } : {}),
            ...(args.status ? { status: args.status } : {}),
          }),
        );
      },
      async numberTypes(args) {
        const found = await operate<{ country: string; offered: boolean; types: NumberType[]; other_types: string[] }>('number_types', { country: args.country });
        return { country: found.country, offered: found.offered, types: found.types, otherTypes: found.other_types };
      },
      async searchNumbers(args) {
        const found = await operate<{
          offered: boolean;
          numbers: {
            phone_number: string;
            friendly_name: string | null;
            locality: string | null;
            region: string | null;
            rate_center: string | null;
            postal_code: string | null;
            address_requirements: AddressRequirement;
            capabilities: { voice: boolean; sms: boolean; mms: boolean };
          }[];
        }>('search_numbers', {
          country: args.country,
          number_type: args.numberType,
          area_code: args.areaCode || undefined,
          contains: args.contains || undefined,
          region: args.region || undefined,
          locality: args.locality || undefined,
          postal_code: args.postalCode || undefined,
          near_number: args.nearNumber || undefined,
          voice: args.voice,
          sms: args.sms,
        });
        return {
          offered: found.offered,
          numbers: found.numbers.map((row) => ({
            e164: row.phone_number,
            friendlyName: row.friendly_name,
            locality: row.locality,
            region: row.region,
            rateCenter: row.rate_center,
            postalCode: row.postal_code,
            addressRequirements: row.address_requirements,
            capabilities: row.capabilities,
          })),
        };
      },
      async numberPrices(args) {
        const found = await operate<{ currency: string | null; prices: { number_type: NumberType; base_price: string | null; current_price: string | null }[] }>(
          'number_prices',
          { country: args.country },
        );
        return {
          currency: found.currency,
          prices: found.prices.map((row) => ({ numberType: row.number_type, basePrice: row.base_price, currentPrice: row.current_price })),
        };
      },
      async purchaseNumber(args) {
        return toNumber(
          await operate<NumberRow>('purchase_number', {
            subaccount_sid: args.subaccountSid,
            phone_number: args.e164,
            voice_url: args.voiceUrl,
            status_callback: args.statusCallback,
          }),
        );
      },
      async configureNumber(args) {
        return toNumber(
          await operate<NumberRow>('configure_number', {
            subaccount_sid: args.subaccountSid,
            number_sid: args.numberSid,
            voice_url: args.voiceUrl,
            status_callback: args.statusCallback,
          }),
        );
      },
      releaseNumber: (args) => operate('release_number', { subaccount_sid: args.subaccountSid, number_sid: args.numberSid }),
    },

    provisioner: {
      async findSubaccounts(args) {
        return toRemote(await operate<RemoteRows>('find_subaccounts', { friendly_name: args.friendlyName }));
      },
      async createSubaccount(args) {
        const created = await operate<{ sid: string; signing_secret: string | null }>('create_subaccount', {
          friendly_name: args.friendlyName,
        });
        return { sid: created.sid, signingSecret: created.signing_secret || null };
      },
      async subaccountSigningSecret(args) {
        const found = await operate<{ signing_secret: string }>('subaccount_signing_secret', {
          subaccount_sid: args.subaccountSid,
        });
        return found.signing_secret;
      },
      createApiKey: (args) =>
        operate('create_api_key', { subaccount_sid: args.subaccountSid, friendly_name: args.friendlyName }),
      createTwimlApp: (args) =>
        operate('create_twiml_app', {
          subaccount_sid: args.subaccountSid,
          friendly_name: args.friendlyName,
          voice_url: args.voiceUrl,
        }),
    },
  };
}
