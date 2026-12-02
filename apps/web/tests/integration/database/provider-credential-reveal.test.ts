import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Transaction-owned fixtures: no live providers and no changes survive the suite.
const pg = new Client(process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
const operator = randomUUID();
const outsider = randomUUID();
const organization = randomUUID();
const account = randomUUID();
const role = randomUUID();
const value = `synthetic-${randomUUID()}`;

beforeAll(async () => {
  await pg.connect();
  await pg.query('begin');
  await pg.query('update public.platform_settings set operating_organization_id = null where singleton');
  for (const id of [operator, outsider]) {
    await pg.query("insert into auth.users (id, aud, role, email) values ($1, 'authenticated', 'authenticated', $2)", [id, `${id}@example.test`]);
  }
  await pg.query('insert into public.organizations (id, name, created_by) values ($1, $2, $3)', [organization, 'Credential disclosure fixture', operator]);
  await pg.query('insert into public.roles (id, organization_id, name, capabilities, created_by) values ($1,$2,$3,$4,$5)',
    [role, organization, 'Operator', [], operator]);
  await pg.query('insert into public.memberships (organization_id,user_id,role_id,created_by) values ($1,$2,$3,$4)', [organization, operator, role, operator]);
  await pg.query("insert into public.platform_staff(user_id,name,capabilities) values ($1,'Reveal fixture',array['platform.providers']),($2,'Outside fixture',array['platform.providers'])", [operator, outsider]);
  await pg.query('update public.platform_settings set operating_organization_id=$1 where singleton', [organization]);
  const secret = (await pg.query('select vault.create_secret($1) as id', [value])).rows[0].id;
  await pg.query("insert into public.platform_provider_accounts(id,provider_key,label,credential_kind,secret_id,credential_set_at) values ($1,'openai','Reveal fixture','api_key',$2,now())", [account, secret]);
});
afterAll(async () => { await pg.query('rollback'); await pg.end(); });

async function asCaller<T>(user: string, run: () => Promise<T>): Promise<T> {
  await pg.query('savepoint disclosure');
  try {
    await pg.query('set local role authenticated');
    await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: user, role: 'authenticated', is_anonymous: false })]);
    return await run();
  } finally {
    await pg.query('rollback to savepoint disclosure');
  }
}
const reveal = () => pg.query('select public.reveal_provider_account_credential($1) as value', [account]);

describe('explicit provider credential disclosure', () => {
  it('reveals only to the authorized operating member and atomically records identifiers without the value', async () => {
    await asCaller(operator, async () => {
      expect((await reveal()).rows[0].value).toBe(value);
      await pg.query('reset role');
      const events = (await pg.query("select organization_id,actor_id,entity_id,payload from public.events where action='provider.credential_revealed' and entity_id=$1", [account])).rows;
      expect(events).toEqual([{ organization_id: organization, actor_id: operator, entity_id: account, payload: {} }]);
      expect(JSON.stringify(events)).not.toContain(value);
    });
  });
  it('refuses staff without operating membership', async () => {
    await expect(asCaller(outsider, reveal)).rejects.toMatchObject({ code: '42501' });
  });
  it('rechecks removal of provider authority with the same identity', async () => {
    await pg.query("update public.platform_staff set capabilities=array['platform.health'] where user_id=$1", [operator]);
    try { await expect(asCaller(operator, reveal)).rejects.toMatchObject({ code: '42501' }); }
    finally { await pg.query("update public.platform_staff set capabilities=array['platform.providers'] where user_id=$1", [operator]); }
  });
  it('refuses an operating member without platform authority', async () => {
    await pg.query('delete from public.platform_staff where user_id=$1', [operator]);
    try { await expect(asCaller(operator, reveal)).rejects.toMatchObject({ code: '42501' }); }
    finally { await pg.query("insert into public.platform_staff(user_id,name,capabilities) values ($1,'Reveal fixture',array['platform.providers'])", [operator]); }
  });
  it('allows inspection of a disabled account without enabling its use', async () => {
    await pg.query("update public.platform_provider_accounts set status='disabled' where id=$1", [account]);
    await asCaller(operator, async () => expect((await reveal()).rows[0].value).toBe(value));
  });
  it('grants anonymous callers no disclosure command and human callers no machine reader', async () => {
    const rows = (await pg.query("select has_function_privilege('anon','public.reveal_provider_account_credential(uuid)','EXECUTE') as anonymous, has_function_privilege('authenticated','public.read_provider_account_credential(uuid)','EXECUTE') as machine_reader")).rows;
    expect(rows).toEqual([{ anonymous: false, machine_reader: false }]);
  });
  it('refuses an anonymous authenticated identity even when a staff row and membership exist', async () => {
    await expect(asCaller(operator, async () => {
      await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({sub:operator,role:'authenticated',is_anonymous:true})]);
      return reveal();
    })).rejects.toMatchObject({ code: '42501' });
  });
});
