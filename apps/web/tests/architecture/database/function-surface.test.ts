import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { stackValue } from '@/tests/support/test-stack';

/**
 * The shape of the function surface, asked of the real local Postgres.
 *
 * `app` holds the helpers and definer functions the rest of the schema leans on. It is not an
 * exposed schema and only `authenticated` holds USAGE on it, but neither fact is the guarantee:
 * a privileged function is executable by the roles that need it and by nobody else, so a later
 * change to schema exposure cannot open all of them at once.
 */

const CONNECTION =
  stackValue('SUPABASE_DB_URL');

let pg: Client;
beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();
});
afterAll(async () => {
  await pg.end();
});

describe('SECURITY DEFINER functions in app', () => {
  it('none is executable by PUBLIC or anon', async () => {
    const { rows } = await pg.query(
      `select p.proname
         from pg_proc p
        where p.pronamespace = 'app'::regnamespace
          and p.prosecdef
          and (has_function_privilege('public', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))
        order by 1`,
    );
    expect(rows.map((row) => row.proname)).toEqual([]);
  });

  it('each one that a signed-in role runs has been granted by name', async () => {
    // What `authenticated` can execute among them is a short, deliberate list. A new entry needs
    // a reason, written here next to it.
    const { rows } = await pg.query(
      `select p.proname
         from pg_proc p
        where p.pronamespace = 'app'::regnamespace
          and p.prosecdef
          and has_function_privilege('authenticated', p.oid, 'execute')
          and p.prorettype <> 'pg_catalog.trigger'::regtype
        order by 1`,
    );
    expect(rows.map((row) => row.proname)).toEqual(
      [
        // The authorization vocabulary: policies and invoker functions call these as the caller.
        // Restrictive message policies hide mailbox confirmation codes from operators.
        'notification_verification_message',
        'current_external_customer',
        'current_external_tenant',
        'current_role_id',
        'current_tenant_ids',
        'has_capability',
        // The organizations where the caller's role holds one permission, for a row policy that
        // must evaluate it once per statement rather than once per row (`customer.read`).
        'tenant_ids_with',
        'is_organization_member',
        'is_platform_staff',
        'require_platform_staff',
        // The same pair, narrowed to one named platform permission rather than platform-staff
        // membership in general (Work Order A0) — `has_platform_capability` for a policy
        // predicate, `require_platform_capability` for a door's own body.
        'has_platform_capability',
        'require_platform_capability',
        // Called by invoker functions (`open_call`, `set_calling_number`, the entitlement readers)
        // and by one policy (`publishes_bookings`).
        // A colleague's public name only (account locale, timezone and avatar stay private),
        // returned for an organization the caller is a member of (`current_tenant_ids`), through a
        // definer function because the profile table itself is readable only by its owner.
        'member_display_names',
        'may_spend_on',
        // A document-link policy's one question about a file, asked without re-entering the file's own
        // read policies (which read the links back and would recurse).
        'is_organization_file',
        // Whether a path is still named by a file or an import, so its bytes may be removed.
        'storage_path_is_referenced',
        'phone_number_owner',
        // The one writer of the Work events that start automation rules, called by the invoker Work
        // operations once they have made the change. It names the signed-in person and nobody else, and
        // `app` is not exposed, so no member reaches it with an event of their own (ADR-078).
        'record_work_item_event',
        'plan_grants_feature',
        'publishes_bookings',
        // `open_call`'s own gate, one layer under `may_spend_on`: an allowance and the prepaid
        // purse are two separate questions, and this is the one that answers both at once with
        // enough provenance to tell a caller which refused it.
        'spend_decision',
        // `open_call`'s destination rule (who may ring which number), which reads contacts, the
        // call list and received calls the caller may not read directly. It answers true only to a
        // member of the named business who holds `call.place` (20261119171617), so asking it
        // directly discloses nothing about a business the caller may not call for.
        'outbound_destination_allowed',
        // The seller side of GildOps' own Finance (ADR-057): the business that sells GildOps, whether
        // the caller is a member of it, and whether their role there holds one Finance permission.
        // Row policies on plans, subscriptions and supplier costs call all three as the caller.
        'platform_seller_id',
        'platform_seller_member',
        'platform_seller_has',
        // Refuses a recurring price-book item on a one-off line. `add_work_item_priced_line` is an
        // invoker function and calls it as the caller; it reads only the named items' pricing model.
        'require_one_off_items',
        // Whether the caller may read (or manage) a business's own expenses: a member there, holding
        // the Finance record permission, with the Expenses Feature available. The read policies on
        // expenses, expense categories and expense attributions call it as the caller; it answers
        // only about the caller's own memberships and permissions.
        'expenses_allowed',
        // Whether the caller may read saved pricing scenarios in a business: an active membership
        // with `cost.read` and a pricing Feature. The `pricing_scenarios` and `pricing_scenario_revisions` read
        // policies call it as the caller; it answers only about the caller's own memberships.
        'pricing_scenarios_readable',
        // Whether the caller's own business may change a one-off (`price_book`) or recurring
        // (`recurring_items`) catalog item. The `price_book_items` insert and update policies and the
        // invoker `create_price_book_item` and `update_price_book_item` call it as the caller; it
        // answers false for any business the caller is not a member of (20261222160000).
        'price_book_change_allowed',
        // Whether the caller's own business holds Quoting (`quote_creation`). The `work_item_priced_lines`
        // insert and `customer_commercial_proposals` update policies call it as the caller; it answers
        // false for any business the caller is not a member of (20261222170000).
        'quoting_allowed',
        // Whether the caller may see (or work) a business's leads: Marketing's own permission or CRM's, asked
        // through `has_capability`, so only of the caller's own memberships. Lead policies and readers call it
        // as the caller (ADR-076).
        'may_access_leads',
        // Whether the caller may read forecasts in a business: a member there with `cost.read` and the pricing
        // Feature. The `pricing_forecasts` and `pricing_forecast_revisions` read policies call it (ADR-077).
        'pricing_forecasts_readable',
        // Closes the caller's own waiting Agent suggestion with the job they themselves made from it, in the
        // same business. It refuses anybody else's run, a settled one, and a job somebody else made.
        'record_agent_action_result',
        // Whether the caller's own business may start a card payment. The `payment_requests` insert policy calls
        // it as the caller; it answers false for any business the caller is not a member of (ADR-079).
        'card_payments_offered',
      ].sort(),
    );
  });

  it('an unusable-by-design function refuses a signed-in role rather than running', async () => {
    await pg.query('begin');
    try {
      await pg.query('set local role authenticated');
      for (const call of [
        'select app.due_scheduled_automations(interval \'1 minute\')',
        'select app.due_reading_automations()',
      ]) {
        await expect(pg.query(call)).rejects.toMatchObject({ code: '42501' });
        await pg.query('rollback');
        await pg.query('begin');
        await pg.query('set local role authenticated');
      }
    } finally {
      await pg.query('rollback');
    }
  });

  it('the one grant a signed-in role keeps for an invoker caller still works', async () => {
    await pg.query('begin');
    try {
      await pg.query('set local role authenticated');
      const { rows } = await pg.query(`select app.phone_number_owner('+10000000000') as owner`);
      expect(rows[0].owner).toBeNull();
    } finally {
      await pg.query('rollback');
    }
  });
});

describe('objects removed as dead surface stay removed', () => {
  it('has none of the functions that had no caller', async () => {
    // `public.sync_phone_number` is deliberately not named here any more: `20261006000004`
    // dropped it as dead, but `20261013000001` (Work Order 3) recreated it under the same name
    // to close the audit gap on `phone_numbers`' one real writer — origin and `created_by` on
    // every row. `phone-numbers.test.ts` and `messaging.test.ts` both call it as that one real
    // writer, so re-listing it here would be asserting the thing this slice built back in should
    // stay gone, which is the opposite of what happened. It still has no caller from application
    // code (`apps/web`/`apps/api`) — only from these two integration tests — which is a real,
    // separate gap: the Twilio provisioning flow that creates the underlying provider resource
    // does not yet call this to make the number usable. Flagged rather than invented here.
    //
    // `release_phone_number_assignment` and `set_user_phone_number_preference` are not named either:
    // `20261006000004` said they would "come back with the feature that needs them, shaped by it",
    // and `20261022000039/2` brought them back for the Numbers page — release an assignment, and
    // dial from a number assigned to you. `call-lifecycle.test.ts` calls both.
    const { rows } = await pg.query(
      `select n.nspname || '.' || p.proname as name
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where (n.nspname, p.proname) in (
          ('public', 'store_integration_secret'), ('public', 'retail_rate_at'),
          -- Retired with the global usage price and the plan agreement (20261122000001): usage is
          -- priced by the plans a business holds, and a plan is sold only as a subscription.
          ('app', 'retail_rate_at'), ('public', 'effective_retail_rates'), ('public', 'resolve_commercial_retail_rate'),
          ('public', 'record_plan_assignment'), ('public', 'record_organization_plan_agreement'),
          ('app', 'write_plan_agreement'), ('public', 'record_platform_billing_notice'),
          ('public', 'add_runtime_mapping'), ('public', 'remove_runtime_mapping'),
          ('app', 'enable_default_modules'))`,
    );
    expect(rows).toEqual([]);
  });

  it('keeps the writer of a tenant credential to the machine role', async () => {
    const { rows } = await pg.query(
      `select has_function_privilege('authenticated', 'public.store_integration_credential(uuid, text)', 'execute') as signed_in,
              has_function_privilege('integration_operator', 'public.store_integration_credential(uuid, text)', 'execute') as machine`,
    );
    expect(rows[0]).toEqual({ signed_in: false, machine: true });
  });
});

describe('platform SQL enforcement', () => {
  it('leaves no membership-only public command or privileged policy branch', async () => {
    const commands = await pg.query(
      "select proname from pg_proc where pronamespace = 'public'::regnamespace and prosrc like '%app.require_platform_staff()%'",
    );
    expect(commands.rows).toEqual([]);
    const policies = await pg.query(
      "select schemaname, tablename, policyname from pg_policies where schemaname in ('public','storage') and (coalesce(qual,'') || coalesce(with_check,'')) like '%app.is_platform_staff()%'",
    );
    expect(policies.rows).toEqual([]);
  });

  it('pins privileged platform search paths and removes public execution', async () => {
    const { rows } = await pg.query(
      `select proname from pg_proc
        where pronamespace = 'public'::regnamespace
          and prosrc like '%app.require_platform_capability(%'
          and (not coalesce(proconfig @> array['search_path=""'], false)
            or has_function_privilege('anon', oid, 'execute')
            or has_function_privilege('public', oid, 'execute'))`,
    );
    expect(rows).toEqual([]);
  });

  it('keeps internal plan, subscription and pricing cores inaccessible to clients', async () => {
    const { rows } = await pg.query(
      `select proname from pg_proc where pronamespace = 'app'::regnamespace
        and proname in ('write_plan_assignment', 'write_subscription', 'write_subscription_line', 'write_subscription_agreed_price',
                        'provision_platform_line', 'subscription_line_price', 'usage_price_at', 'require_subscription_manager', 'require_priced_line')
        and (has_function_privilege('authenticated', oid, 'execute')
          or has_function_privilege('anon', oid, 'execute')
          or has_function_privilege('public', oid, 'execute'))`,
    );
    expect(rows).toEqual([]);
  });
});

describe('index and key hygiene', () => {
  it('has no two indexes on one table with the same key columns and predicate', async () => {
    const { rows } = await pg.query(
      `select indrelid::regclass::text as table_name
         from pg_index
        where indrelid in (select oid from pg_class where relnamespace = 'public'::regnamespace)
        group by indrelid, indkey, indclass, coalesce(pg_get_expr(indpred, indrelid), ''), coalesce(pg_get_expr(indexprs, indrelid), '')
       having count(*) > 1`,
    );
    expect(rows).toEqual([]);
  });

  it('gives agent_run_documents its document as identity', async () => {
    const { rows } = await pg.query(
      `select pg_get_constraintdef(oid) as def from pg_constraint
        where conrelid = 'public.agent_run_documents'::regclass and contype = 'p'`,
    );
    expect(rows).toEqual([{ def: 'PRIMARY KEY (organization_id, document_id)' }]);
  });

  it('leaves no public table without a primary key', async () => {
    const { rows } = await pg.query(
      `select relname from pg_class c
        where relnamespace = 'public'::regnamespace and relkind = 'r'
          and not exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisprimary)`,
    );
    expect(rows).toEqual([]);
  });
});
