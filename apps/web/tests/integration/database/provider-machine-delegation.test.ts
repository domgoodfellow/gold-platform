import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { holdPlatformProviderTables, releasePlatformProviderTables } from '@/tests/support/exclusive';

/**
 * Platform machine delegation (ADR-061) against real PostgreSQL: who may delegate, what a delegation
 * may run, and that its authority is decided again at claim, execution and recording. Everything runs
 * inside one transaction that is rolled back.
 */
const pg = new Client(process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
const AUTOMATION_ACTOR = '00000000-0000-4000-8000-0000000000a2';
const STORED_SECRET = `synthetic-delegated-secret-${randomUUID()}`;
const [operator, colleague, staffOutsider, organization, otherOrganization, tenant, foreignTenant, role, account, otherAccount, openaiAccount] =
  Array.from({ length: 11 }, () => randomUUID());

beforeAll(async () => {
  await pg.connect();
  await holdPlatformProviderTables(pg);
  await pg.query('begin');
  // No other delegation may be due while these tests claim.
  await pg.query("update public.platform_machine_delegations set enabled=false where status='active'");
  await pg.query('update public.platform_settings set operating_organization_id=null where singleton');
  for (const id of [operator, colleague, staffOutsider]) await pg.query("insert into auth.users(id,aud,role,email,is_anonymous) values($1,'authenticated','authenticated',$2,false)", [id, `${id}@example.test`]);
  for (const id of [organization, otherOrganization, tenant, foreignTenant]) await pg.query("insert into public.organizations(id,name,created_by) values($1,'Delegation fixture',$2)", [id, operator]);
  await pg.query("insert into public.roles(id,organization_id,name,capabilities,created_by) values($1,$2,'Operator',array['organization.manage'],$3)", [role, organization, operator]);
  await pg.query("insert into public.memberships(organization_id,user_id,role_id,created_by,display_name) values($1,$2,$3,$2,'Dana Operator'),($1,$4,$3,$2,'Colleague')", [organization, operator, role, colleague]);
  await pg.query("insert into public.platform_staff(user_id,name,capabilities) values($1,'Delegation fixture',array['platform.providers']),($2,'Colleague fixture',array['platform.providers']),($3,'Outside fixture',array['platform.providers'])", [operator, colleague, staffOutsider]);
  await pg.query('update public.platform_settings set operating_organization_id=$1 where singleton', [organization]);
  await pg.query("insert into public.platform_provider_accounts(id,provider_key,label,credential_kind,verification_state) values($1,'twilio','Delegated parent','auth_token','verified'),($2,'twilio','Other parent','auth_token','verified'),($3,'openai','Model account','api_key','unverified')", [account, otherAccount, openaiAccount]);
  const vault = (await pg.query('select vault.create_secret($1) as id', [STORED_SECRET])).rows[0].id;
  await pg.query('update public.platform_provider_accounts set secret_id=$2, credential_set_at=now() where id=$1', [account, vault]);
  await pg.query("insert into public.organization_provider_bindings(organization_id,provider_key,status,external_account_id,provider_account_id) values($1,'twilio','active','ACtenant',$3),($2,'twilio','active','ACforeign',$4)", [tenant, foreignTenant, account, otherAccount]);
});
afterAll(async () => { await pg.query('rollback'); await releasePlatformProviderTables(pg); await pg.end(); });

async function as<T>(role: 'authenticated' | 'provider_operator' | 'automation_runner' | 'anon', user: string, run: () => Promise<T>, anonymous = false): Promise<T> {
  await pg.query('savepoint delegation_actor');
  try {
    await pg.query(`set local role ${role}`);
    await pg.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role, is_anonymous: anonymous })]);
    const result = await run();
    await pg.query('reset role');
    await pg.query('release savepoint delegation_actor');
    return result;
  } catch (error) {
    await pg.query('rollback to savepoint delegation_actor');
    throw error;
  }
}
const delegate = (operations: string[] = ['verify', 'reconcile'], accountId = account, org = organization) =>
  pg.query('select public.delegate_provider_check($1,$2,$3,$4::text[],$5) as id', [org, accountId, 'Twilio account check', operations, 60]);
const claim = () => pg.query('select public.claim_due_provider_checks(5) as claims').then((r) => r.rows[0].claims as { delegationId: string; runId: string; organizationId: string; accountId: string; operations: string[] }[]);
const context = (id: string, operation: string) => pg.query('select public.delegated_provider_check_context($1,$2) as context', [id, operation]);
const evidence = (operation: string, extra: object = {}) => ({ operation, outcome: 'succeeded', conclusion: 'no_problems', account: { id: account }, scope: { organizationId: organization }, findings: [], counts: {}, findingsTotal: 0, ...extra });
const record = (id: string, request: string, result: object, observations: object[] = []) =>
  pg.query('select public.record_delegated_provider_check($1,$2,$3::jsonb,$4::jsonb) as result', [id, request, JSON.stringify(result), JSON.stringify(observations)]);
const makeDue = (id: string) => pg.query('update public.platform_machine_delegations set next_run_at=now()-interval \'1 minute\' where id=$1', [id]);

describe('platform machine delegation', () => {
  let delegation: string;

  it('lets only a current provider operator in the operating organization delegate observational checks', async () => {
    delegation = await as('authenticated', operator, async () => (await delegate()).rows[0].id);
    expect(delegation).toBeTruthy();
    await expect(as('authenticated', staffOutsider, () => delegate(['verify'], otherAccount))).rejects.toMatchObject({ code: '42501' });
    await expect(as('authenticated', operator, () => delegate(['verify'], otherAccount, otherOrganization))).rejects.toMatchObject({ code: '42501' });
    await expect(as('authenticated', operator, () => delegate(['verify'], otherAccount), true)).rejects.toMatchObject({ code: '42501' });
    await expect(as('anon', operator, () => delegate(['verify'], otherAccount))).rejects.toMatchObject({ code: '42501' });
    for (const operations of [['repair'], ['reveal_credential'], ['verify', 'purchase_number'], []]) {
      await expect(as('authenticated', operator, () => delegate(operations, otherAccount))).rejects.toMatchObject({ code: '22023' });
    }
    await expect(as('authenticated', operator, () => delegate(['reconcile'], openaiAccount))).rejects.toMatchObject({ code: '22023' });
    await expect(as('authenticated', operator, () => delegate(['verify']))).rejects.toMatchObject({ code: '23505' });
    const granted = (await pg.query("select actor_id,payload from public.events where entity_id=$1 and action='provider.delegation.granted'", [account])).rows;
    expect(granted).toEqual([expect.objectContaining({ actor_id: operator, payload: expect.objectContaining({ delegation_id: delegation, operations: ['verify', 'reconcile'] }) })]);
  });

  it('gives the delegation no table access and its runtime commands only to the provider runtime', async () => {
    const grants = (await pg.query(`select
      has_table_privilege('authenticated','public.platform_machine_delegations','select') as human_read,
      has_table_privilege('anon','public.platform_machine_delegations','select') as anon_read,
      has_function_privilege('authenticated','public.claim_due_provider_checks(integer)','execute') as human_claim,
      has_function_privilege('automation_runner','public.claim_due_provider_checks(integer)','execute') as scheduler_claim,
      has_function_privilege('provider_operator','public.claim_due_provider_checks(integer)','execute') as runtime_claim,
      has_function_privilege('authenticated','public.record_delegated_provider_check(uuid,uuid,jsonb,jsonb)','execute') as human_record,
      has_function_privilege('authenticated','public.delegated_provider_check_context(uuid,text)','execute') as human_context,
      has_function_privilege('anon','public.delegate_provider_check(uuid,uuid,text,text[],integer)','execute') as anon_delegate`)).rows[0];
    expect(grants).toEqual({ human_read: false, anon_read: false, human_claim: false, scheduler_claim: false, runtime_claim: true, human_record: false, human_context: false, anon_delegate: false });
  });

  it('claims a due delegation once, then not again until its interval passes', async () => {
    await makeDue(delegation);
    const first = await as('provider_operator', AUTOMATION_ACTOR, claim);
    expect(first).toEqual([expect.objectContaining({ delegationId: delegation, organizationId: organization, accountId: account, operations: ['verify', 'reconcile'] })]);
    expect(await as('provider_operator', AUTOMATION_ACTOR, claim)).toEqual([]);
    const next = (await pg.query('select next_run_at > now() + interval \'59 minutes\' as later from public.platform_machine_delegations where id=$1', [delegation])).rows[0];
    expect(next.later).toBe(true);
  });

  it('returns only account metadata and the delegated account\'s standings, never a credential', async () => {
    const value = (await as('provider_operator', AUTOMATION_ACTOR, () => context(delegation, 'reconcile'))).rows[0].context;
    expect(Object.keys(value.account).sort()).toEqual(['credential_set_at', 'id', 'label', 'last_verified_at', 'provider_key', 'status', 'verification_state']);
    expect(value.account).toMatchObject({ id: account, provider_key: 'twilio', verification_state: 'verified' });
    expect(JSON.stringify(value)).not.toContain(STORED_SECRET);
    expect(JSON.stringify(value)).not.toContain('secret_id');
    expect(value.standings.some((row: { organization_id: string }) => row.organization_id === tenant)).toBe(true);
  });

  it('records scheduled evidence with the automation actor, delegation, delegator and trigger, applying observations only under its account', async () => {
    const request = randomUUID();
    const observations = [{ organizationId: tenant, state: 'remote_missing', detail: 'Missing at the carrier.' }, { organizationId: foreignTenant, state: 'remote_missing', detail: 'Not delegated.' }];
    const kept = (await as('provider_operator', AUTOMATION_ACTOR, () => record(delegation, request, evidence('reconcile', { conclusion: 'problems_found', counts: { remote_missing: 1 } }), observations))).rows[0].result;
    expect(kept).toMatchObject({ operation: 'reconcile', conclusion: 'problems_found' });
    const bindings = (await pg.query("select organization_id,reconciliation_state from public.organization_provider_bindings where organization_id = any($1::uuid[])", [[tenant, foreignTenant]])).rows;
    expect(Object.fromEntries(bindings.map((row) => [row.organization_id, row.reconciliation_state]))).toEqual({ [tenant]: 'remote_missing', [foreignTenant]: null });
    const event = (await pg.query("select actor_id,organization_id,payload from public.events where payload->>'request_id'=$1", [request])).rows[0];
    expect(event).toMatchObject({ actor_id: AUTOMATION_ACTOR, organization_id: organization, payload: { trigger: 'schedule', delegation_id: delegation, delegated_by: operator, principal: 'Twilio account check' } });
    const history = (await as('authenticated', operator, () => pg.query('select public.provider_operation_history($1,$2) as history', [organization, account]))).rows[0].history;
    expect(history.find((row: { requestId: string }) => row.requestId === request)).toMatchObject({ trigger: 'schedule', principalName: 'Twilio account check', delegatedByName: 'Dana Operator', delegationId: delegation });
    expect(history.find((row: { action: string }) => row.action === 'provider.delegation.granted')).toMatchObject({ actorName: 'Dana Operator' });
  });

  it('refuses forged evidence: another account, scope, operation or conclusion', async () => {
    for (const forged of [evidence('verify', { account: { id: otherAccount } }), evidence('verify', { scope: { organizationId: otherOrganization } }),
      evidence('reveal_credential'), evidence('verify', { conclusion: 'refused' })]) {
      await expect(as('provider_operator', AUTOMATION_ACTOR, () => record(delegation, randomUUID(), forged))).rejects.toMatchObject({ code: '22023' });
    }
  });

  it('refuses an operation that was not delegated', async () => {
    const verifyOnly = await as('authenticated', operator, async () => (await delegate(['verify'], otherAccount)).rows[0].id);
    await expect(as('provider_operator', AUTOMATION_ACTOR, () => context(verifyOnly, 'reconcile'))).rejects.toMatchObject({ code: '42501' });
    const kept = (await as('provider_operator', AUTOMATION_ACTOR, () => record(verifyOnly, randomUUID(), evidence('reconcile', { account: { id: otherAccount } })))).rows[0].result;
    expect(kept).toMatchObject({ outcome: 'failed', conclusion: 'refused', refusal: 'operation_not_delegated' });
    await as('authenticated', operator, () => pg.query('select public.revoke_provider_check_delegation($1,$2)', [organization, verifyOnly]));
  });

  it('stops at once when the delegator loses provider authority or operating Membership, and records the refusal', async () => {
    for (const [withdraw, restore, reason] of [
      ["update public.platform_staff set capabilities=array['platform.health'] where user_id=$1", "update public.platform_staff set capabilities=array['platform.providers'] where user_id=$1", 'delegator_lacks_authority'],
      ['delete from public.memberships where user_id=$1 and organization_id=$2', "insert into public.memberships(organization_id,user_id,role_id,created_by,display_name) values($2,$1,$3,$1,'Dana Operator')", 'delegator_not_member'],
    ] as const) {
      await pg.query(withdraw, withdraw.includes('memberships') ? [operator, organization] : [operator]);
      try {
        await expect(as('provider_operator', AUTOMATION_ACTOR, () => context(delegation, 'verify'))).rejects.toMatchObject({ code: '42501' });
        expect((await as('provider_operator', AUTOMATION_ACTOR, () => record(delegation, randomUUID(), evidence('verify')))).rows[0].result).toMatchObject({ conclusion: 'refused', refusal: reason });
        await makeDue(delegation);
        // Refused at the claim: recorded there and returned flagged, so the clock can count it; never run.
        expect(await as('provider_operator', AUTOMATION_ACTOR, claim)).toEqual([expect.objectContaining({ delegationId: delegation, refusal: reason })]);
        const refused = (await pg.query("select payload from public.events where action='provider.account_checked' and payload->>'delegation_id'=$1 and payload->'result'->>'refusal'=$2", [delegation, reason])).rows;
        expect(refused.length).toBeGreaterThanOrEqual(2);
      } finally {
        await pg.query(restore, restore.includes('memberships') ? [operator, organization, role] : [operator]);
      }
    }
    const failures = (await as('authenticated', operator, () => pg.query("select kind,subject from public.platform_failures where kind='provider_check'"))).rows;
    expect(failures.length).toBeGreaterThan(0);
    expect(failures.every((row) => row.subject === 'Twilio account check')).toBe(true);
  });

  it('pauses, resumes and revokes; a paused or revoked delegation is not claimed and a revoked one is refused', async () => {
    await as('authenticated', colleague, () => pg.query('select public.change_provider_check_delegation($1,$2,null,null,false)', [organization, delegation]));
    await makeDue(delegation);
    expect(await as('provider_operator', AUTOMATION_ACTOR, claim)).toEqual([]);
    await as('authenticated', colleague, () => pg.query('select public.change_provider_check_delegation($1,$2,null,null,true)', [organization, delegation]));
    expect((await as('provider_operator', AUTOMATION_ACTOR, claim)).map((row) => row.delegationId)).toEqual([delegation]);
    await expect(as('authenticated', staffOutsider, () => pg.query('select public.revoke_provider_check_delegation($1,$2)', [organization, delegation]))).rejects.toMatchObject({ code: '42501' });
    await as('authenticated', colleague, () => pg.query('select public.revoke_provider_check_delegation($1,$2)', [organization, delegation]));
    await expect(as('provider_operator', AUTOMATION_ACTOR, () => context(delegation, 'verify'))).rejects.toMatchObject({ code: '42501' });
    expect((await as('provider_operator', AUTOMATION_ACTOR, () => record(delegation, randomUUID(), evidence('verify')))).rows[0].result).toMatchObject({ conclusion: 'refused', refusal: 'revoked' });
    await makeDue(delegation);
    expect(await as('provider_operator', AUTOMATION_ACTOR, claim)).toEqual([]);
    // One transaction, one timestamp: compare who did what, not the order the rows sort in.
    const actions = (await pg.query("select action,actor_id from public.events where entity_id=$1 and action like 'provider.delegation.%'", [account])).rows;
    expect(Object.fromEntries(actions.map((row) => [row.action, row.actor_id]))).toEqual({
      'provider.delegation.granted': operator, 'provider.delegation.paused': colleague,
      'provider.delegation.resumed': colleague, 'provider.delegation.revoked': colleague,
    });
    expect(actions).toHaveLength(4);
    expect((await as('authenticated', operator, () => pg.query('select public.provider_check_delegations($1,$2) as rows', [organization, account]))).rows[0].rows).toEqual([]);
  });

  it('keeps human and Agent evidence able to state its conclusion, and refuses an unknown one', async () => {
    const human = (conclusion: string) => pg.query('select public.record_provider_check($1,$2,$3,$4,$5::jsonb) as result', [operator, account, randomUUID(), 'human', JSON.stringify(evidence('verify', { conclusion }))]);
    expect((await as('provider_operator', operator, () => human('not_completed'))).rows[0].result).toMatchObject({ conclusion: 'not_completed' });
    await expect(as('provider_operator', operator, () => human('refused'))).rejects.toMatchObject({ code: '22023' });
  });
});
