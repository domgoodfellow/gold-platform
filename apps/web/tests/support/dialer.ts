import type { Client } from 'pg';

/**
 * Gives a test business the Dialer the way a business without a Plan holds it: the Dialer's
 * module wanted and a paid term for it, recorded against the business's first member. Callbacks
 * need it, and the database refuses them without it (20261216140000), so a suite that works
 * callbacks starts from a business that has bought what it is using.
 */
export async function holdDialer(pg: Client, organizationId: string): Promise<void> {
  await pg.query(
    `with actor as (select user_id from public.memberships where organization_id = $1 order by created_at, user_id limit 1)
     insert into public.organization_modules (organization_id, module_key, enabled_by)
     select $1, 'reception', user_id from actor
     on conflict do nothing`,
    [organizationId],
  );
  await pg.query(
    `with actor as (select user_id from public.memberships where organization_id = $1 order by created_at, user_id limit 1)
     insert into public.organization_commercial_terms (organization_id, product_key, period_start, period_end, quantity, price_minor, currency, recorded_by, note)
     select $1, 'module:reception', '2020-01-01', '9999-12-31', 1, 0, 'CAD', user_id, 'Dialer test fixture' from actor
      where not exists (select 1 from public.organization_commercial_terms t
                         where t.organization_id = $1 and t.product_key = 'module:reception'
                           and t.period_start <= current_date and t.period_end > current_date)`,
    [organizationId],
  );
}

/**
 * Gives a test business a number every member who may place calls can call from, for every kind of
 * call: the business's own number (`external`, so it is ready without a carrier), shared, with
 * every outbound use allowed and decided. Since 20261217100000 a call is opened only from a number
 * the caller may use for that kind of call, so a suite that places calls starts from a business
 * that has one. Returns the number's id.
 */
export async function holdCallingNumber(
  pg: Client,
  organizationId: string,
  e164: string,
  uses: readonly ('callback' | 'service' | 'sales')[] = ['callback', 'service', 'sales'],
): Promise<string> {
  const { rows } = await pg.query<{ id: string }>(
    `insert into public.phone_numbers
       (organization_id, e164, origin, voice_inbound_enabled, sms_inbound_enabled, outbound_shared, outbound_uses, outbound_uses_reviewed)
     values ($1, $2, 'external', false, false, true, $3, true)
     on conflict (organization_id, e164) do update
       set outbound_shared = true, outbound_uses = excluded.outbound_uses, outbound_uses_reviewed = true,
           voice_outbound_enabled = true, lifecycle = 'active', outbound_restriction_reason = null, outbound_restricted_at = null
     returning id`,
    [organizationId, e164, uses],
  );
  return rows[0].id;
}
