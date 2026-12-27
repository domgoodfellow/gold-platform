export type SupplierRateState = { error: string | null; recorded: boolean };
export const SUPPLIER_RATE_INITIAL: SupplierRateState = { error: null, recorded: false };
export type CostComponentState = { error: string | null; recorded: boolean };
export const COST_COMPONENT_INITIAL: CostComponentState = { error: null, recorded: false };
export type CostModelState = { error: string | null; saved: string | null };
export const COST_MODEL_INITIAL: CostModelState = { error: null, saved: null };
