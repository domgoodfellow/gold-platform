import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAgentFromTemplate } from '@/lib/application/ai/agents';
import type { AgentConfiguration } from '@/lib/domain/ai/agents';
import type { Db } from '@/lib/db/types';
import { addMember } from '@/lib/domain/tenancy/members';
import { createRole } from '@/lib/domain/tenancy/roles';
import { holdPlatformProviderTables, releasePlatformProviderTables } from '@/tests/support/exclusive';
import { foundBusiness } from '@/tests/support/founding';

/**
 * A voice test as the database decides it. The API is never trusted to have checked: every rule here
 * holds for someone calling the function directly.
 */
const SUPABASE_URL = process.env.SUPABASE_URL ?? '';
const ANON_KEY = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

type Person = { db: SupabaseClient; userId: string; email: string };
type Business = Person & { organizationId: string };

let pg: Client;
let mine: Business;
let other: Business;
let account: string;
let priorAssignment: Record<string, unknown> | undefined;

async function person(label: string): Promise<Person> {
  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `${label}-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  const db = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const signedIn = await db.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  return { db, userId: created.data.user.id, email };
}

async function entitle(business: Business) {
  await pg.query("insert into public.organization_modules(organization_id,module_key,enabled_by) values($1,'assistant',$2) on conflict do nothing", [business.organizationId, business.userId]);
  await pg.query(
    `insert into public.organization_commercial_terms(organization_id,product_key,period_start,period_end,quantity,price_minor,currency,recorded_by,note)
     values($1,'module:assistant','2020-01-01','9999-12-31',1,0,null,$2,'voice agent test')`,
    [business.organizationId, business.userId],
  );
}

async function business(label: string, entitled = true): Promise<Business> {
  const owner = await person(label);
  const founded = { ...owner, organizationId: await foundBusiness({ ownerEmail: owner.email, name: `${label} Ltd`, currency: 'CAD' }) };
  if (entitled) await entitle(founded);
  return founded;
}

async function receptionist(owner: Business, change: (configuration: AgentConfiguration) => AgentConfiguration = (configuration) => configuration) {
  const id = await createAgentFromTemplate(owner.db as unknown as Db, owner.organizationId, { template: 'receptionist', answers: { name: 'Alex', business: 'GildOps', about: 'We help businesses.', contact: 'Dominic' } });
  const { data } = await owner.db.from('ai_assistants').select('*').eq('id', id).single();
  const configuration = change({ ...data.configuration, voice: { ...data.configuration.voice, voiceId: 'voice-1', voiceName: 'Sarah' } });
  const saved = await owner.db.rpc('save_ai_assistant', { p_organization_id: owner.organizationId, p_id: id, p_name: data.name, p_instructions: data.instructions, p_configuration: configuration, p_expected_draft: data.draft_number });
  if (saved.error) throw saved.error;
  return { id, draft: data.draft_number + 1 };
}

const admit = (who: Person, organizationId: string, agent: { id: string; draft: number }, testId = randomUUID()) =>
  who.db.rpc('admit_voice_agent_test', { p_organization_id: organizationId, p_assistant_id: agent.id, p_test_id: testId, p_expected_draft: agent.draft });

/** Runs as the API's machine role, which is the only role that may. */
async function machine<T = unknown>(call: string, values: unknown[]): Promise<T> {
  await pg.query('begin');
  try {
    await pg.query('set local role provider_operator');
    const { rows } = await pg.query(`select public.${call} as result`, values);
    await pg.query('commit');
    return rows[0].result as T;
  } catch (error) {
    await pg.query('rollback');
    throw error;
  }
}
const settle = (id: string, state: string, seconds: number | null, status = 'done') =>
  machine<string>('settle_voice_agent_test($1,$2,$3,$4,$5)', [id, state, status, seconds, { call_duration_secs: seconds }]);
const readiness = async (who: Business) => (await who.db.rpc('voice_agent_readiness', { p_organization_id: who.organizationId })).data;
const assign = (model = 'eleven_flash_v2_5') => pg.query(
  `insert into public.platform_ai_runtime_assignments(capability,provider_service_id,provider_account_id,model,updated_by)
   select 'voice_agent_test',id,$1,$2,$3 from public.platform_provider_services where provider_key='elevenlabs' and key='conversational_agents'
   on conflict(capability) do update set provider_service_id=excluded.provider_service_id,provider_account_id=excluded.provider_account_id,model=excluded.model`,
  [account, model, mine.userId],
);

beforeAll(async () => {
  pg = new Client(process.env.SUPABASE_DB_URL);
  await pg.connect();
  await holdPlatformProviderTables(pg);
  mine = await business('voice-mine');
  other = await business('voice-other');
  priorAssignment = (await pg.query("select * from public.platform_ai_runtime_assignments where capability='voice_agent_test'")).rows[0];
  const secret = (await pg.query('select vault.create_secret($1) as id', [`synthetic-${randomUUID()}`])).rows[0].id;
  account = (await pg.query(
    `insert into public.platform_provider_accounts(provider_key,label,external_account_id,credential_kind,secret_id,credential_set_at,verification_state)
     values('elevenlabs',$1,$1,'api_key',$2,now(),'verified') returning id`,
    [`Voice agent test ${randomUUID()}`, secret],
  )).rows[0].id;
  await assign();
}, 90_000);

afterAll(async () => {
  await pg.query("delete from public.platform_ai_runtime_assignments where capability='voice_agent_test'");
  if (priorAssignment) await pg.query('insert into public.platform_ai_runtime_assignments select * from jsonb_populate_record(null::public.platform_ai_runtime_assignments,$1)', [priorAssignment]);
  await pg.query('delete from public.voice_agent_tests where provider_account_id=$1', [account]);
  await pg.query('delete from public.voice_agent_bindings where provider_account_id=$1', [account]);
  await pg.query('delete from public.platform_provider_accounts where id=$1', [account]);
  await releasePlatformProviderTables(pg);
  await pg.end();
});

describe('an agent made from a template', () => {
  it('belongs to one business, which edits its own copy', async () => {
    const first = await receptionist(mine);
    const second = await receptionist(other);
    const renamed = await mine.db.rpc('save_ai_assistant', { p_organization_id: mine.organizationId, p_id: first.id, p_name: 'Robin', p_instructions: 'Mine only.', p_configuration: { channel: 'voice', voice: { voiceId: 'voice-9' } }, p_expected_draft: first.draft });
    expect(renamed.error).toBeNull();
    const untouched = (await other.db.from('ai_assistants').select('name,configuration').eq('id', second.id).single()).data!;
    expect(untouched.name).toBe('Alex');
    expect(untouched.configuration.voice.voiceId).toBe('voice-1');
    expect((await other.db.from('ai_assistants').select('id').eq('id', first.id)).data).toEqual([]);
    const stale = await mine.db.rpc('save_ai_assistant', { p_organization_id: mine.organizationId, p_id: first.id, p_name: 'Late', p_instructions: 'x', p_configuration: {}, p_expected_draft: first.draft });
    expect(stale.error?.message).toContain('Reload before saving');
  });

  it('refuses voice settings outside their range or of an unknown kind, and leaves other agents as they were', async () => {
    for (const voice of [{ speed: 5 }, { stability: 'high' }, { maxTestSeconds: 6000 }, { apiKey: 'x' }, { voiceId: '../agents' }, []]) {
      const result = await mine.db.rpc('save_ai_assistant', { p_organization_id: mine.organizationId, p_id: null, p_name: 'Bad', p_instructions: 'x', p_configuration: { voice }, p_expected_draft: null });
      expect(result.error?.message, JSON.stringify(voice)).toBe('Invalid voice settings.');
    }
    const { rows } = await pg.query("select app.ai_instructions('Core','{\"tone\":\"Warm\"}'::jsonb) as plain, app.ai_instructions('Core','{\"identity\":\"You are Alex.\"}'::jsonb) as named");
    expect(rows[0].plain).toBe('Core\nTone: Warm\nBoundaries: \nEscalation: ');
    expect(rows[0].named.startsWith('Identity: You are Alex.\nCore')).toBe(true);
  });
});

describe('who may test', () => {
  it('refuses another business, a member who only asks, a manager who may not ask, and someone signed out', async () => {
    const agent = await receptionist(mine);
    expect((await admit(other, mine.organizationId, agent)).error?.code).toBe('42501');
    expect((await admit(other, other.organizationId, agent)).error?.code).toBe('42501');
    for (const capabilities of [['assistant.ask'], ['organization.manage']]) {
      const member = await person('voice-member');
      const roleId = await createRole(mine.db as unknown as Db, { organizationId: mine.organizationId, name: `Voice ${randomUUID().slice(0, 6)}`, capabilities });
      await addMember(mine.db as unknown as Db, { organizationId: mine.organizationId, email: member.email, roleId });
      expect((await admit(member, mine.organizationId, agent)).error?.code, capabilities[0]).toBe('42501');
    }
    const anonymous = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false } });
    expect((await anonymous.rpc('voice_agent_readiness', { p_organization_id: mine.organizationId })).error).not.toBeNull();
    expect((await pg.query('select count(*)::int as n from public.voice_agent_tests where assistant_id=$1', [agent.id])).rows[0].n).toBe(0);
  });

  it('keeps the records and the machine’s own functions out of a person’s reach', async () => {
    for (const table of ['voice_agent_tests', 'voice_agent_bindings']) expect((await mine.db.from(table).select('*')).error, table).not.toBeNull();
    const id = randomUUID();
    for (const [name, values] of [
      ['voice_agent_test_context', { p_test_id: id }],
      ['open_voice_agent_tests', { p_organization_id: mine.organizationId }],
      ['claim_voice_agent_binding', { p_test_id: id }],
      ['record_voice_agent_binding', { p_test_id: id, p_event: 'released' }],
      ['issue_voice_agent_test', { p_test_id: id, p_external_conversation_id: 'x' }],
      ['settle_voice_agent_test', { p_test_id: id, p_state: 'ended' }],
    ] as const) expect((await mine.db.rpc(name, values)).error?.code, name).toBe('42501');
  });

  it('needs the business to have the Agent', async () => {
    const without = await business('voice-unentitled', false);
    await pg.query("delete from public.organization_modules where organization_id=$1 and module_key='assistant'", [without.organizationId]);
    const agent = await receptionist(without);
    expect((await readiness(without)).entitled).toBe(false);
    expect((await admit(without, without.organizationId, agent)).error?.message).toBe('This business does not have the Agent.');
  });
});

describe('what a test needs', () => {
  it('names the first thing missing from the saved draft', async () => {
    const says = async (change: (configuration: AgentConfiguration) => AgentConfiguration) => (await admit(mine, mine.organizationId, await receptionist(mine, change))).error?.message;
    expect(await says((configuration) => ({ ...configuration, channel: 'website_chat' }))).toBe("Set the agent's channel to Voice before testing.");
    expect(await says((configuration) => ({ ...configuration, voice: { ...configuration.voice, voiceId: '' } }))).toBe('Choose a voice before testing.');
    const agent = await receptionist(mine);
    expect((await admit(mine, mine.organizationId, { ...agent, draft: agent.draft - 1 })).error).toMatchObject({ code: 'P0001', message: 'Agent changed. Reload before testing.' });
  });

  it('needs an assigned, credentialed account, and says only that voice is or is not set up', async () => {
    const agent = await receptionist(mine);
    await pg.query("update public.platform_provider_accounts set status='disabled' where id=$1", [account]);
    try {
      expect((await readiness(mine)).credential).toBe('missing');
      expect((await admit(mine, mine.organizationId, agent)).error?.message).toBe('Voice testing is not set up yet.');
    } finally {
      await pg.query("update public.platform_provider_accounts set status='active' where id=$1", [account]);
    }
    expect(JSON.stringify(await readiness(mine))).not.toMatch(/eleven|account|secret/i);
  });

  it('can be assigned only to the service that runs conversations', async () => {
    const pairing = async (capability: string, provider: string, service: string) => {
      await pg.query('begin');
      try {
        await pg.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: mine.userId, role: 'authenticated' })]);
        await pg.query("insert into public.platform_staff(user_id,name,capabilities) values($1,'Voice pairing',array['platform.providers']) on conflict(user_id) do update set capabilities=excluded.capabilities", [mine.userId]);
        const { rows } = await pg.query('select id from public.platform_provider_services where provider_key=$1 and key=$2', [provider, service]);
        await pg.query('select public.record_ai_runtime_assignment($1,$2,$3,$4)', [capability, rows[0].id, account, 'eleven_flash_v2_5']);
        return null;
      } catch (error) {
        return (error as Error).message;
      } finally {
        await pg.query('rollback');
      }
    };
    expect(await pairing('voice_agent_test', 'elevenlabs', 'conversational_agents')).toBeNull();
    expect(await pairing('operator_assistant', 'elevenlabs', 'conversational_agents')).not.toBeNull();
    expect(await pairing('voice_agent_test', 'openai', 'responses')).not.toBeNull();
  });
});

describe('one test from admission to usage', () => {
  it('runs the draft it was admitted with, prepares one provider agent, and is metered once', async () => {
    const agent = await receptionist(mine);
    const before = (await readiness(mine)).used_seconds;
    const id = randomUUID();
    expect((await admit(mine, mine.organizationId, agent, id)).data).toBe(id);
    expect((await admit(mine, mine.organizationId, agent, id)).data).toBe(id);
    expect((await readiness(mine)).used_seconds).toBe(before + 180);

    // Saving again does not change what this test runs.
    await mine.db.rpc('save_ai_assistant', { p_organization_id: mine.organizationId, p_id: agent.id, p_name: 'Renamed', p_instructions: 'New words.', p_configuration: { channel: 'voice' }, p_expected_draft: agent.draft });
    const context = await machine<Record<string, unknown>>('voice_agent_test_context($1)', [id]);
    expect(context).toMatchObject({ name: 'Alex', draft_number: agent.draft, model: 'eleven_flash_v2_5', operating: false });
    expect(context.instructions).toContain('Identity: You are Alex, the AI receptionist for GildOps.');

    const binding = await machine<{ id: string; external_agent_id: string | null }>('claim_voice_agent_binding($1)', [id]);
    expect(binding.external_agent_id).toBeNull();
    const second = randomUUID();
    expect((await admit(mine, mine.organizationId, { id: agent.id, draft: agent.draft + 1 }, second)).error?.message).toBe('Choose a voice before testing.');
    expect(await machine('claim_voice_agent_binding($1)', [id])).toBeNull();

    const note = (event: string, external: string | null = null) => machine('record_voice_agent_binding($1,$2,$3)', [id, event, external]);
    await note('creating');
    expect((await pg.query('select creation_attempted_at from public.voice_agent_bindings where id=$1', [binding.id])).rows[0].creation_attempted_at).not.toBeNull();
    await note('created', 'external-1');
    await expect(note('creating')).rejects.toThrow('already exists');
    await expect(note('created', 'external-2')).rejects.toThrow('conflict');
    await note('synchronized');
    await note('released');
    await expect(note('synchronized')).rejects.toThrow('no longer holds');

    const conversation = `conversation-${randomUUID()}`;
    await machine('issue_voice_agent_test($1,$2)', [id, conversation]);
    await expect(machine('issue_voice_agent_test($1,$2)', [id, 'again'])).rejects.toThrow('not waiting to start');
    expect((await admit(mine, mine.organizationId, agent, id)).error?.message).toContain('already started');

    expect((await other.db.rpc('end_voice_agent_test', { p_organization_id: other.organizationId, p_test_id: id })).data).toBe(false);
    expect((await mine.db.rpc('end_voice_agent_test', { p_organization_id: mine.organizationId, p_test_id: id })).data).toBe(true);
    expect(await settle(id, 'issued', null, 'processing')).toBe('issued');
    expect((await readiness(mine)).used_seconds).toBe(before + 180);
    expect(await settle(id, 'ended', 42)).toBe('ended');
    expect(await settle(id, 'ended', 9_999)).toBe('ended');
    expect((await readiness(mine)).used_seconds).toBe(before + 42);
    const { rows } = await pg.query('select meter_id,quantity::int,provider_key from public.usage_events where organization_id=$1 and reference=$2', [mine.organizationId, `voice-test:${id}`]);
    expect(rows).toEqual([{ meter_id: 'ai_voice_test_seconds', quantity: 42, provider_key: 'elevenlabs' }]);
    // A test is not a telephone call.
    expect((await pg.query('select count(*)::int as n from public.voice_agent_sessions where organization_id=$1', [mine.organizationId])).rows[0].n).toBe(0);
  });

  it('gives back what an unused test reserved, and stops at the month’s limit', async () => {
    const owner = await business('voice-limit');
    const agent = await receptionist(owner);
    const id = randomUUID();
    await admit(owner, owner.organizationId, agent, id);
    await machine('issue_voice_agent_test($1,$2)', [id, `conversation-${id}`]);
    expect(await settle(id, 'unused', null, 'absent')).toBe('unused');
    expect((await readiness(owner)).used_seconds).toBe(0);

    const long = randomUUID();
    await admit(owner, owner.organizationId, agent, long);
    await machine('issue_voice_agent_test($1,$2)', [long, `conversation-${long}`]);
    await settle(long, 'ended', 3_500);
    expect((await admit(owner, owner.organizationId, agent)).error?.message).toBe("This month's voice testing time is used up.");
    expect((await readiness(mine)).used_seconds).toBeLessThan(3_500);
  });

  it('refuses a second conversation while one is running, and allows it once the first is over', async () => {
    const owner = await business('voice-twice');
    const agent = await receptionist(owner);
    const id = randomUUID();
    await admit(owner, owner.organizationId, agent, id);
    await machine('issue_voice_agent_test($1,$2)', [id, `conversation-${id}`]);
    await settle(id, 'issued', null, 'in-progress');
    expect((await admit(owner, owner.organizationId, agent)).error?.message).toContain('still running');
    await owner.db.rpc('end_voice_agent_test', { p_organization_id: owner.organizationId, p_test_id: id });
    expect((await admit(owner, owner.organizationId, agent)).error).toBeNull();
  });

  it('lets a tested draft be deleted and keeps the record of the test', async () => {
    const owner = await business('voice-delete');
    const agent = await receptionist(owner);
    const id = randomUUID();
    await admit(owner, owner.organizationId, agent, id);
    await machine('claim_voice_agent_binding($1)', [id]);
    expect((await owner.db.rpc('delete_ai_assistant', { p_organization_id: owner.organizationId, p_id: agent.id })).error).toBeNull();
    expect((await pg.query('select assistant_id from public.voice_agent_tests where id=$1', [id])).rows).toEqual([{ assistant_id: null }]);
  });
});
