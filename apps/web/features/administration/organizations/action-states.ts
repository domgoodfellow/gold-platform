export type ProvisionTwilioState = { error: string | null; provisioned: boolean };
export const PROVISION_TWILIO_INITIAL: ProvisionTwilioState = { error: null, provisioned: false };
export type RegisterResourceState = { error: string | null; recorded: boolean };
export type SetResourceStatusState = RegisterResourceState;
export const SET_RESOURCE_STATUS_INITIAL: SetResourceStatusState = { error: null, recorded: false };
export type SupportSessionState = { error: string | null };
export const SUPPORT_SESSION_INITIAL: SupportSessionState = { error: null };
export type SaveTemplateState = { error: string | null; saved: string | null };
export const SAVE_TEMPLATE_INITIAL: SaveTemplateState = { error: null, saved: null };
export type NumberCommandState = { error: string | null; done: string | null };
export const NUMBER_COMMAND_INITIAL: NumberCommandState = { error: null, done: null };
export type NumberSearchState = {
  error: string | null;
  query: { country: string; numberType: 'local' | 'mobile' | 'toll_free' } | null;
  numbers: { e164: string; friendlyName: string | null; locality: string | null; region: string | null; capabilities: { voice: boolean; sms: boolean; mms: boolean } }[];
  quote: { currency: string | null; monthly: string | null } | null;
};
export const NUMBER_SEARCH_INITIAL: NumberSearchState = { error: null, query: null, numbers: [], quote: null };
