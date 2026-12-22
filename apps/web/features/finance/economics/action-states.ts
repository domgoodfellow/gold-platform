/** A save that failed names each field it refused in `fieldErrors`; `error` is for the whole form. */
export type DraftScenarioState = { error: string | null; fieldErrors: Record<string, string>; saved: boolean };
export const DRAFT_SCENARIO_INITIAL: DraftScenarioState = { error: null, fieldErrors: {}, saved: false };
export type AssumptionState = { error: string | null; recorded: boolean };
export const ASSUMPTION_INITIAL: AssumptionState = { error: null, recorded: false };
