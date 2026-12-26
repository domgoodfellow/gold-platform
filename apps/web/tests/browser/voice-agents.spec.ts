import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';
import { DEMO_PASSWORD } from '../../scripts/demo/businesses';
import { holdPlatformProviderTables, releasePlatformProviderTables } from '../support/exclusive';
import { LOCAL_JWT_SECRET } from '../support/invoice-document-writer';
import { loadDemoContext, OWNER_STORAGE_STATE } from './helpers';
import { chooseOption } from './select-field';

/**
 * A receptionist from its template to the test drawer: the real pages, the real API (`apps/api/dev.py`)
 * and the real database, with a made-up ElevenLabs on this machine. Every address outside this machine
 * is blocked, so no conversation can take place: the live half is held by voice-agent.test.tsx, and a
 * real one is a person's to start.
 */
test.use({ storageState: OWNER_STORAGE_STATE, actionTimeout: 15_000, permissions: ['microphone'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

const API_PORT = 8320; // Where the browser environment's server looks for the API (scripts/test-env.mjs).
const PROVIDER_PORT = 8321;
const shots = path.resolve(__dirname, '../../../../.artifacts/voice-agents');
const VOICES = [
  ['Sarah', 'female', 'young', 'american'], ['Roger', 'male', 'middle aged', 'american'], ['Alice', 'female', 'middle aged', 'british'],
  ['George', 'male', 'middle aged', 'british'], ['River', 'neutral', 'middle aged', 'american'], ['Charlotte', 'female', 'young', 'swedish'],
].map(([name, gender, age, accent]) => ({ voice_id: `voice-${name.toLowerCase()}`, name, category: 'premade', labels: { gender, age, accent }, preview_url: `http://127.0.0.1:${PROVIDER_PORT}/sample.wav` }));

let provider: Server;
let api: ChildProcess;
let pg: Client;
let account: string;
let term: string | undefined;
let priorAssignment: Record<string, unknown> | undefined;
const created: Record<string, unknown>[] = [];

/** A quarter of a second of silence, so a sample can really be played. */
function silence(): Buffer {
  const samples = 2_000;
  const file = Buffer.alloc(44 + samples, 128);
  file.write('RIFF', 0); file.writeUInt32LE(36 + samples, 4); file.write('WAVEfmt ', 8); file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22);
  file.writeUInt32LE(8_000, 24); file.writeUInt32LE(8_000, 28); file.writeUInt16LE(1, 32); file.writeUInt16LE(8, 34); file.write('data', 36); file.writeUInt32LE(samples, 40);
  return file;
}

function fakeProvider(): Server {
  return createServer((request, response) => {
    const url = new URL(request.url!, 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const send = (status: number, body: unknown) => { response.writeHead(status, { 'content-type': 'application/json' }); response.end(JSON.stringify(body)); };
      if (url.pathname === '/sample.wav') { response.writeHead(200, { 'content-type': 'audio/wav' }); return response.end(silence()); }
      if (url.pathname === '/v2/voices') {
        const wanted = url.searchParams;
        const found = VOICES.filter((voice) => voice.name.toLowerCase().includes((wanted.get('search') ?? '').toLowerCase()) && (!wanted.get('gender') || voice.labels.gender === wanted.get('gender')));
        const from = Number(wanted.get('next_page_token') ?? 0);
        return send(200, { voices: found.slice(from, from + 4), has_more: from + 4 < found.length, next_page_token: String(from + 4) });
      }
      if (url.pathname.startsWith('/v1/voices/')) {
        const voice = VOICES.find((item) => item.voice_id === url.pathname.split('/').pop());
        return voice ? send(200, voice) : send(404, {});
      }
      if (url.pathname === '/v1/convai/agents/create') {
        created.push({ ...JSON.parse(Buffer.concat(chunks).toString()), agent_id: `agent-${created.length + 1}`, version_id: '1' });
        return send(200, { agent_id: created.at(-1)!.agent_id });
      }
      if (url.pathname === '/v1/convai/conversation/token') return send(200, { token: 'made-up', conversation_id: `conversation-${randomUUID()}` });
      if (url.pathname.startsWith('/v1/convai/agents/')) return send(200, created.find((agent) => agent.agent_id === url.pathname.split('/').pop()) ?? {});
      return send(404, {});
    });
  });
}

async function assign(on: boolean) {
  await pg.query("delete from public.platform_ai_runtime_assignments where capability='voice_agent_test'");
  if (on) await pg.query(
    `insert into public.platform_ai_runtime_assignments(capability,provider_service_id,provider_account_id,model,updated_by)
     select 'voice_agent_test',s.id,$1,'eleven_flash_v2_5',(select id from auth.users where email=$2) from public.platform_provider_services s where s.provider_key='elevenlabs' and s.key='conversational_agents'`,
    [account, loadDemoContext().ownerEmail],
  );
}

test.beforeAll(async () => {
  mkdirSync(shots, { recursive: true });
  provider = fakeProvider();
  await new Promise<void>((resolve) => provider.listen(PROVIDER_PORT, '127.0.0.1', resolve));
  api = spawn('python', ['dev.py'], {
    cwd: path.resolve(__dirname, '../../../api'),
    env: { ...process.env, PORT: String(API_PORT), SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_ANON_KEY!, SUPABASE_JWT_SECRET: LOCAL_JWT_SECRET, ELEVENLABS_API_BASE: `http://127.0.0.1:${PROVIDER_PORT}` },
    stdio: 'ignore',
  });
  await expect.poll(() => fetch(`http://127.0.0.1:${API_PORT}/`).then((response) => response.status, () => 0), { timeout: 30_000 }).toBeGreaterThan(0);

  pg = new Client(process.env.SUPABASE_DB_URL);
  await pg.connect();
  await holdPlatformProviderTables(pg);
  const { organizationId, ownerEmail } = loadDemoContext();
  await pg.query("insert into public.organization_modules(organization_id,module_key,enabled_by) select $1,'assistant',id from auth.users where email=$2 on conflict do nothing", [organizationId, ownerEmail]);
  term = (await pg.query(
    `insert into public.organization_commercial_terms(organization_id,product_key,period_start,period_end,quantity,price_minor,currency,recorded_by,note)
     select $1,'module:assistant','2020-01-01','9999-12-31',1,0,null,id,'voice agent browser test' from auth.users where email=$2 returning id`, [organizationId, ownerEmail])).rows[0].id;
  priorAssignment = (await pg.query("select * from public.platform_ai_runtime_assignments where capability='voice_agent_test'")).rows[0];
  const secret = (await pg.query('select vault.create_secret($1) as id', [`synthetic-${randomUUID()}`])).rows[0].id;
  account = (await pg.query(
    `insert into public.platform_provider_accounts(provider_key,label,external_account_id,credential_kind,secret_id,credential_set_at,verification_state)
     values('elevenlabs',$1,$1,'api_key',$2,now(),'verified') returning id`, [`Voice browser ${randomUUID()}`, secret])).rows[0].id;
});

test.afterAll(async () => {
  api?.kill();
  provider?.close();
  if (!pg) return;
  await assign(false);
  if (priorAssignment) await pg.query('insert into public.platform_ai_runtime_assignments select * from jsonb_populate_record(null::public.platform_ai_runtime_assignments,$1)', [priorAssignment]);
  await pg.query('delete from public.voice_agent_tests where provider_account_id=$1', [account]);
  await pg.query('delete from public.voice_agent_bindings where provider_account_id=$1', [account]);
  await pg.query('delete from public.platform_provider_accounts where id=$1', [account]);
  if (term) await pg.query('delete from public.organization_commercial_terms where id=$1', [term]);
  await releasePlatformProviderTables(pg);
  await pg.end();
});

const capture = (page: Page, name: string) => page.screenshot({ path: path.join(shots, `${name}.png`) });
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

test('a receptionist is made from a template, given a voice and taken to the test drawer', async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const outside = (url: URL) => !['localhost', '127.0.0.1'].includes(url.hostname);
  const blocked: string[] = [];
  await page.route(outside, (route) => { blocked.push(route.request().url()); return route.abort(); });
  await page.routeWebSocket(outside, (socket) => { blocked.push(socket.url()); void socket.close(); });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await assign(false);
  const { organizationId, ownerEmail } = loadDemoContext();

  // Create it.
  await page.goto(`/organizations/${organizationId}/ai/agents`);
  await page.getByRole('button', { name: 'New agent', exact: true }).first().click();
  await expect(page.getByRole('list', { name: 'Templates' }).getByRole('listitem')).toHaveCount(7);
  await capture(page, '2-templates');
  await page.getByRole('button', { name: /^Receptionist/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Alex');
  await page.getByLabel('Business name').fill('GildOps');
  await page.getByLabel('What the business does').fill('GildOps helps businesses set up AI receptionists, website chat assistants and workflow automations. The team confirms availability and pricing.');
  await page.getByLabel('Main contact').fill('Dominic');
  await capture(page, '2b-template-form');
  await page.getByRole('button', { name: 'Create draft', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Alex', exact: true })).toBeVisible();
  const agentId = new URL(page.url()).pathname.split('/').pop()!;
  await expect(page.getByText('Receptionist, version 1')).toBeVisible();
  await capture(page, '3-general');

  // With nothing connected, it says so everywhere it matters and offers nothing that would fail.
  const sections = page.getByRole('navigation', { name: 'Agent configuration' });
  await sections.getByRole('button', { name: 'Voice', exact: true }).click();
  await expect(page.getByText('Voice is not set up yet. GildOps needs to connect it.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose voice' })).toBeDisabled();
  await capture(page, '8-missing-configuration');
  await assign(true);
  const editor = `/organizations/${organizationId}/ai/agents/${agentId}`;

  // Instructions, saved and reviewed with the rules nobody can edit.
  await page.goto(`${editor}?section=instructions`);
  await expect(page.getByRole('textbox', { name: 'Greeting', exact: true })).toHaveValue("Thanks for calling GildOps. I'm Alex, the AI receptionist. This is a test, so please use made-up details. How can I help?");
  await capture(page, '4-instructions');

  // Choose a voice.
  await page.goto(`${editor}?section=voice`);
  await page.getByRole('button', { name: 'Choose voice' }).click();
  const voices = page.getByRole('list', { name: 'Voices' });
  await expect(voices.getByRole('listitem')).toHaveCount(4);
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect(voices.getByRole('listitem')).toHaveCount(6);
  await page.getByRole('button', { name: 'Play Sarah' }).click();
  await capture(page, '5-voice-browser');
  await chooseOption(page.getByRole('combobox', { name: 'Gender' }), 'female');
  await expect(voices.getByRole('listitem')).toHaveCount(3);
  await page.getByRole('searchbox', { name: 'Search voices' }).fill('ali');
  await page.keyboard.press('Enter');
  await expect(voices.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Search voices' }).fill('');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Choose Sarah' }).click();
  await page.getByRole('checkbox', { name: 'Canadian French' }).check();
  await page.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Draft saved' })).toBeVisible();
  await page.reload();
  await expect(page.getByText('Sarah', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play Sarah' })).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Canadian French' })).toBeChecked();
  await capture(page, '6-selected-voice');
  await sections.getByRole('button', { name: 'Instructions', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Greeting after switching to Canadian French' })).toHaveValue(/GildOps/);
  await page.getByRole('button', { name: 'Review all' }).click();
  await expect(page.getByRole('heading', { name: 'Platform rules, which cannot be changed' })).toBeVisible();
  await capture(page, '4b-full-instructions');
  await page.keyboard.press('Escape');

  // The drawer is ready, and only a press starts anything.
  await page.getByRole('button', { name: 'Test agent', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start test' })).toBeEnabled();
  await capture(page, '7-test-drawer');
  expect(created).toEqual([]);
  await page.getByRole('button', { name: 'Start test' }).click();
  // Everything up to the conversation is real; the provider's own servers are out of reach.
  await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible({ timeout: 60_000 });
  await capture(page, '7b-test-failed');
  expect(created).toHaveLength(1);
  expect(created[0]).toMatchObject({ conversation_config: { tts: { voice_id: 'voice-sarah' }, conversation: { max_duration_seconds: 180 } }, platform_settings: { auth: { enable_auth: true } } });
  expect(blocked.some((url) => url.includes('elevenlabs.io'))).toBe(true);
  const { rows } = await pg.query('select state,draft_number,model from public.voice_agent_tests where assistant_id=$1', [agentId]);
  expect(rows).toEqual([{ state: 'issued', draft_number: 2, model: 'eleven_flash_v2_5' }]);

  // On a phone and a tablet.
  for (const [width, height] of [[768, 1024], [390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`${editor}?section=voice`);
    await expect(page.getByRole('button', { name: 'Change voice' })).toBeEnabled();
    expect(await fits(page)).toBe(true);
    await capture(page, `9-voice-${width}`);
    await page.getByRole('button', { name: 'Test agent', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Start test' })).toBeVisible();
    expect(await fits(page)).toBe(true);
    await capture(page, `9-test-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/organizations/${organizationId}/ai/agents`);
  await expect(page.getByRole('link', { name: /Alex/ }).filter({ visible: true })).toBeVisible();
  await capture(page, '1-agents');
  expect(errors).toEqual([]);

  // Nothing but the draft and its test exists: no customer, task, message or call came of it.
  const owner = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
  expect((await owner.auth.signInWithPassword({ email: ownerEmail, password: DEMO_PASSWORD })).error).toBeNull();
  expect((await owner.from('ai_assistant_deployments').select('id').eq('assistant_id', agentId)).data).toEqual([]);
  expect((await pg.query('select count(*)::int as n from public.voice_agent_sessions where organization_id=$1', [organizationId])).rows[0].n).toBe(0);
  expect((await owner.rpc('delete_ai_assistant', { p_organization_id: organizationId, p_id: agentId })).error).toBeNull();
});
