import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { holdPlatformProviderTables, releasePlatformProviderTables } from '@/tests/support/exclusive';

const pg = new Client(process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
const [operator, outsider, organization, otherOrganization, role, account, request] = Array.from({ length: 7 }, () => randomUUID());
const evidence = {
  operation: 'reconcile', outcome: 'succeeded', account: { id: account }, scope: { organizationId: organization },
  findings: [{ organizationId: otherOrganization, health: 'remote_missing', detail: 'Subaccount missing.' }],
  findingsTotal: 1, counts: { remote_missing: 1 }, recommendations: [{ kind: 'review_organization', requiresHumanReview: true }],
};

beforeAll(async () => {
  await pg.connect();
  await holdPlatformProviderTables(pg);
  await pg.query('begin');
  await pg.query('update public.platform_settings set operating_organization_id=null where singleton');
  for (const id of [operator, outsider]) await pg.query("insert into auth.users(id,aud,role,email,is_anonymous) values($1,'authenticated','authenticated',$2,false)", [id, `${id}@example.test`]);
  for (const id of [organization, otherOrganization]) await pg.query("insert into public.organizations(id,name,created_by) values($1,'Diagnostic fixture',$2)", [id, operator]);
  await pg.query("insert into public.roles(id,organization_id,name,capabilities,created_by) values($1,$2,'Operator',array['organization.manage'],$3)", [role, organization, operator]);
  await pg.query('insert into public.memberships(organization_id,user_id,role_id,created_by) values($1,$2,$3,$2)', [organization, operator, role]);
  await pg.query("insert into public.platform_staff(user_id,name,capabilities) values($1,'Check fixture',array['platform.providers']),($2,'Outside fixture',array['platform.providers'])", [operator, outsider]);
  await pg.query('update public.platform_settings set operating_organization_id=$1 where singleton', [organization]);
  await pg.query("insert into public.platform_provider_accounts(id,provider_key,label,credential_kind) values($1,'twilio','Check fixture','auth_token')", [account]);
});
afterAll(async () => { await pg.query('rollback'); await releasePlatformProviderTables(pg); await pg.end(); });

async function as<T>(role: 'authenticated' | 'provider_operator', user: string, run: () => Promise<T>, anonymous = false): Promise<T> {
  await pg.query('savepoint check_actor');
  try {
    await pg.query(`set local role ${role}`);
    await pg.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user, role, is_anonymous: anonymous })]);
    return await run();
  } finally { await pg.query('rollback to savepoint check_actor'); }
}
const actor = (org = organization, id = account) => pg.query('select public.provider_check_actor($1,$2) as id', [org, id]);
const record = (result = evidence, trigger = 'agent') => pg.query('select public.record_provider_check($1,$2,$3,$4,$5::jsonb) as result', [operator, account, request, trigger, JSON.stringify(result)]);

describe('provider check authority and retained evidence', () => {
  it('admits only a current nonanonymous provider operator in the configured operating scope', async () => {
    await as('authenticated', operator, async () => expect((await actor()).rows[0].id).toBe(operator));
    await expect(as('authenticated', outsider, () => actor())).rejects.toMatchObject({ code: '42501' });
    await expect(as('authenticated', operator, () => actor(otherOrganization))).rejects.toMatchObject({ code: '42501' });
    await expect(as('authenticated', operator, () => actor(organization, randomUUID()))).rejects.toMatchObject({ code: '42501' });
    await expect(as('authenticated', operator, () => actor(), true)).rejects.toMatchObject({ code: '42501' });
  });
  it('keeps exact provider counts separate from bounded dashboard previews', async () => {
    for (let n=0;n<10;n++) await pg.query("insert into public.platform_provider_accounts(id,provider_key,label,credential_kind) values($1,'openai','Count fixture','api_key')",[randomUUID()]);
    const expected=(await pg.query("select count(*)::int as n from public.platform_provider_accounts where status='active' and verification_state<>'verified'")).rows[0].n;
    await as('authenticated',operator,async () => {
      const summary=(await pg.query('select public.provider_operational_overview($1) as summary',[organization])).rows[0].summary;
      expect(summary.findingsTotal).toBe(expected);
      expect(summary.accounts).toHaveLength(8);
      expect(summary.accounts.every((row:object)=>!('secret_id' in row))).toBe(true);
    });
    await expect(as('authenticated',operator,()=>pg.query('select public.provider_operational_overview($1)',[otherOrganization]))).rejects.toMatchObject({code:'42501'});
  });
  it('reserves result recording for the provider runtime; no anonymous, human or automation writer', async () => {
    const result = await pg.query("select has_function_privilege('anon','public.provider_operation_history(uuid,uuid,integer,uuid)','execute') as anon_history, has_function_privilege('authenticated','public.record_provider_check(uuid,uuid,uuid,text,jsonb)','execute') as human_write, has_function_privilege('automation_runner','public.record_provider_check(uuid,uuid,uuid,text,jsonb)','execute') as automation_write");
    expect(result.rows[0]).toEqual({ anon_history: false, human_write: false, automation_write: false });
    await expect(as('authenticated', operator, () => record())).rejects.toMatchObject({ code: '42501' });
  });
  it('records actor, scope, trigger and structured result once, then returns the same evidence on replay', async () => {
    await as('provider_operator', operator, async () => {
      expect((await record()).rows[0].result).toEqual(evidence);
      expect((await record()).rows[0].result).toEqual(evidence);
      await pg.query('reset role');
      const events = (await pg.query("select actor_id,organization_id,payload from public.events where entity_id=$1 and action='provider.account_checked'", [account])).rows;
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({ actor_id: operator, organization_id: organization, payload: { trigger: 'agent', request_id: request, result: evidence } });
      await pg.query('set local role authenticated');
      const history = (await pg.query('select public.provider_operation_history($1,$2) as history', [organization, account])).rows[0].history;
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({ actorId: operator, accountId: account, operatingOrganizationId: organization, trigger: 'agent', result: evidence });
    });
  });
  it('rejects request identity collisions, forged scope and unsupported evidence', async () => {
    await expect(as('provider_operator', operator, async () => {
      await record();
      return record({ ...evidence, operation: 'verify' });
    })).rejects.toMatchObject({ code: '22023' });
    await expect(as('provider_operator', operator, () => record({ ...evidence, scope: { organizationId: otherOrganization } }))).rejects.toMatchObject({ code: '22023' });
    await expect(as('provider_operator', operator, () => record({ ...evidence, operation: 'reveal_credential' }))).rejects.toMatchObject({ code: '22023' });
    await expect(as('provider_operator', operator, () => record(evidence, 'automation'))).rejects.toMatchObject({ code: '22023' });
  });
  it('rechecks revocation for both history reads and machine recording', async () => {
    await pg.query("update public.platform_staff set capabilities=array['platform.health'] where user_id=$1", [operator]);
    try {
      await expect(as('authenticated', operator, () => pg.query('select public.provider_operation_history($1,$2)', [organization, account]))).rejects.toMatchObject({ code: '42501' });
      await expect(as('provider_operator', operator, () => record())).rejects.toMatchObject({ code: '42501' });
    } finally { await pg.query("update public.platform_staff set capabilities=array['platform.providers'] where user_id=$1", [operator]); }
  });
  it('requires platform authority to grant operational tools, alongside existing agent management', async () => {
    const save = () => pg.query("select public.save_ai_assistant($1,null,'Operations','Inspect evidence',$2::jsonb)", [organization, JSON.stringify({ tools: ['reconcile_provider_account'], policy: 'human_approval' })]);
    await as('authenticated', operator, async () => expect((await save()).rows[0].save_ai_assistant).toBeTruthy());
    await pg.query("update public.platform_staff set capabilities=array['platform.health'] where user_id=$1", [operator]);
    try { await expect(as('authenticated', operator, save)).rejects.toMatchObject({ code: '42501' }); }
    finally { await pg.query("update public.platform_staff set capabilities=array['platform.providers'] where user_id=$1", [operator]); }
  });
});
