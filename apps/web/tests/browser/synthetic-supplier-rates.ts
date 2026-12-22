import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';

/**
 * Synthetic supplier, storage and margin figures for one Plan, so a browser journey can show a fully
 * costed package. Local disposable stacks only: every row carries a `source` that says it is a test
 * figure, and `remove` deletes exactly those rows. Nothing here is a real supplier price.
 *
 * At the Plan's Expected usage the Scale demo plan then costs, in CAD:
 * - call minutes: 3,000 × (CA$0.010 PSTN + CA$0.004 client + 2 × CA$0.002 conference) = CA$54.00
 * - storage: 100 GB × 30 days at CA$0.05 per GB-month = CA$5.00
 * so CA$59.00 of direct costs against CA$1,999.00, at or above a 60% target.
 */
export const SYNTHETIC_RATE_MICROS: Record<string, number> = {
  'telephony.pstn.outbound.minute': 1_000_000,
  'telephony.client.minute': 400_000,
  'telephony.conference.participant_minute': 200_000,
};

export type SyntheticRates = { source: string; remove: () => Promise<void> };

export async function installSyntheticSupplierRates(pg: Client, input: { planLabel: string; currency: string }): Promise<SyntheticRates> {
  const url = process.env.SUPABASE_DB_URL ?? '';
  if (url && !/@(127\.0\.0\.1|localhost):/.test(url)) throw new Error('Synthetic supplier rates are written to a local disposable stack only.');
  const source = `synthetic browser test rate ${randomUUID().slice(0, 8)}`;
  const plan = await pg.query<{ id: string }>(`select id from public.platform_plans where label = $1 and kind = 'plan' limit 1`, [input.planLabel]);
  const planId = plan.rows[0]?.id;
  if (!planId) throw new Error(`No Plan labelled ${input.planLabel}.`);
  // One approved rate for each cost component the Plan's metered allowances need, starting a minute ago.
  const components = await pg.query<{ meter_id: string; provider_key: string; cost_meter_key: string; region: string | null; direction: string | null; resource_type: string | null }>(
    `select distinct c.meter_id, c.provider_key, c.cost_meter_key, c.region, c.direction, c.resource_type
       from public.platform_meter_cost_model_components c
      where c.meter_id in (select q.meter_id from public.platform_plan_quotas q where q.plan_id = $1 and q.meter_id is not null)`,
    [planId],
  );
  let offset = 0;
  for (const component of components.rows) {
    const micros = SYNTHETIC_RATE_MICROS[component.cost_meter_key];
    if (micros === undefined) throw new Error(`No synthetic rate for ${component.cost_meter_key}; add one to SYNTHETIC_RATE_MICROS.`);
    offset += 1;
    await pg.query(
      `insert into public.platform_provider_rates (provider_key, meter_id, cost_meter_key, currency, unit_amount_micros, approval_state, effective_from, source, region, direction, resource_type, note)
       values ($1, $2, $3, $4, $5, 'approved', now() - make_interval(secs => 60 + $6), $7, $8, $9, $10, 'Synthetic figure for a browser test; not a supplier price.')`,
      [component.provider_key, component.meter_id, component.cost_meter_key, input.currency, micros, offset, source, component.region, component.direction, component.resource_type],
    );
  }
  // Storage: CA$0.05 for one GB held for 30 days, recorded for no organization (unallocated), in the current month.
  await pg.query(
    `insert into public.platform_infrastructure_cost_components (organization_id, cost_category, allocation_quality, billing_period, native_cost_micros, native_currency, driver_basis, driver_quantity, source, note)
     values (null, 'infrastructure_attributable', 'unallocated', date_trunc('month', now())::date, 5000000, $1, 'byte_days', 30000000000, $2, 'Synthetic figure for a browser test; not an infrastructure bill.')`,
    [input.currency, source],
  );
  await pg.query(
    `insert into public.platform_plan_margin_policies (plan_id, currency, target_margin, warning_margin, hard_floor_margin, effective_from, source, note)
     values ($1, $2, 0.60, 0.50, 0.40, now() - interval '1 minute', $3, 'Synthetic margin policy for a browser test.')`,
    [planId, input.currency, source],
  );
  return {
    source,
    remove: async () => {
      await pg.query('delete from public.platform_provider_rates where source = $1', [source]);
      await pg.query('delete from public.platform_infrastructure_cost_components where source = $1', [source]);
      await pg.query('delete from public.platform_plan_margin_policies where source = $1', [source]);
    },
  };
}
