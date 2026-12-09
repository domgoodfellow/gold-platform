export type ProvisionTwilioState = { error: string | null; provisioned: boolean };
export const PROVISION_TWILIO_INITIAL: ProvisionTwilioState = { error: null, provisioned: false };
export type SupportSessionState = { error: string | null };
export const SUPPORT_SESSION_INITIAL: SupportSessionState = { error: null };
export type SaveTemplateState = { error: string | null; saved: string | null };
export const SAVE_TEMPLATE_INITIAL: SaveTemplateState = { error: null, saved: null };
export type NumberCommandState = { error: string | null; done: string | null };
export const NUMBER_COMMAND_INITIAL: NumberCommandState = { error: null, done: null };
