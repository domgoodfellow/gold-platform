export type AccountFormState = { error: string | null; message?: string; /** The change needs the code sent to the current address first (an older sign-in). */ needsCode?: boolean };
export const ACCOUNT_FORM_INITIAL: AccountFormState = { error: null };
