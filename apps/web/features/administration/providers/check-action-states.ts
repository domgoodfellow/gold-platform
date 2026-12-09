/** What a scheduled check command came to: its refusal in words, or the toast to show. */
export type CheckCommandState = { error: string | null; done: string | null };
export const CHECK_COMMAND_INITIAL: CheckCommandState = { error: null, done: null };
