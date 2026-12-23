// The two reusable disposable test environments, and nothing else (docs/testing.md, "Test environments").
//
//   node scripts/test-env.mjs <command> [db|browser] [options] [-- command to run]
//
//   up        start the environment (creating it the first time) and bring its migrations up to date
//   status    what is running, how far its migrations are, who holds it
//   sync      apply migrations the repository has and the database does not; refuse drift
//   rebuild   rebuild the database from every migration (`supabase db reset`); milestone use
//   run       hold the environment, sync it, and run a command against it (browser: also its server)
//   server    start | stop | status the browser environment's test server
//   types     regenerate lib/db/database.types.ts from gold_test_db
//   down      stop the environment, keeping its data
//
// `infra` (supabase/config.toml) is the owner's working stack. Nothing here reads, starts, migrates or
// stops it: every Supabase command runs with --workdir on this environment's own copy of the project,
// with its own project ID and ports, and the copy is refused if it would name infra's.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, copyFileSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCE = path.join(ROOT, 'supabase');
const WEB = path.join(ROOT, 'apps', 'web');
const HOME = path.join(ROOT, '.artifacts', 'test-env');
const SUPABASE_JS = createRequire(path.join(ROOT, 'package.json')).resolve('supabase/dist/supabase.js');

/**
 * Ports are fixed so that an environment is reused, never re-created, and so that the guard in
 * apps/web/tests/support/test-stack.ts can recognise it. Services no test uses are switched off:
 * Studio, analytics and its log collector (vector), Realtime (the app subscribes to nothing) and the
 * edge runtime (there are no functions). Postgres-meta serves only Studio and is excluded at start.
 */
export const ENVIRONMENTS = {
  db: { project: 'gold_test_db', base: 54420 },
  browser: { project: 'gold_test_browser', base: 54520, app: 3320, unusedApi: 8320 },
};
const EXCLUDED = ['postgres-meta', 'imgproxy', 'studio', 'logflare', 'vector', 'realtime', 'edge-runtime', 'supavisor'];
const DISABLED_SECTIONS = ['studio', 'analytics', 'realtime', 'edge_runtime'];
const SECRET_NAME = /(_API_KEY|_API_KEY_SECRET|_SECRET|_SECRET_KEY|_AUTH_TOKEN|_OIDC_TOKEN)$/;

export const portsFor = (base) => ({
  shadow: base, api: base + 1, db: base + 2, studio: base + 3, mail: base + 4, analytics: base + 7, inspector: base + 8, pooler: base + 9,
});

const paths = (env) => {
  const home = path.join(HOME, env.project);
  return {
    home,
    supabase: path.join(home, 'supabase'),
    state: path.join(home, 'state.json'),
    lock: path.join(home, 'lock.json'),
    env: path.join(home, 'test.env'),
    server: path.join(home, 'server.json'),
    serverLog: path.join(home, 'server.log'),
    fixtures: path.join(home, 'fixtures'),
  };
};

// ---------------------------------------------------------------------------------------------
// The project copy

/** The working stack's ports, read the same way tests/support/test-stack.ts reads them. */
function workingPorts(toml) {
  const found = new Set();
  let section = '';
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) { section = header[1]; continue; }
    const port = /^(port|shadow_port|inspector_port|smtp_port|pop3_port)\s*=\s*(\d+)/.exec(line);
    if (port && section) found.add(Number(port[2]));
  }
  return found;
}

/**
 * The environment's config.toml: the repository's own, with this environment's project ID and ports
 * and the unused services switched off. Every replacement must happen, or the source changed shape
 * and this refuses rather than writing a copy that might share a port with infra.
 */
export function environmentConfig(toml, env) {
  const ports = portsFor(env.base);
  const want = {
    'project_id': `"${env.project}"`,
    'api.port': ports.api, 'db.port': ports.db, 'db.shadow_port': ports.shadow, 'db.pooler.port': ports.pooler,
    'studio.port': ports.studio, 'local_smtp.port': ports.mail, 'analytics.port': ports.analytics, 'edge_runtime.inspector_port': ports.inspector,
    ...Object.fromEntries(DISABLED_SECTIONS.map((section) => [`${section}.enabled`, 'false'])),
  };
  const done = new Set();
  let section = '';
  const lines = toml.split(/\r?\n/).map((raw) => {
    const header = /^\s*\[([^\]]+)\]\s*$/.exec(raw);
    if (header) { section = header[1]; return raw; }
    const assignment = /^(\s*)([a-z_]+)(\s*=\s*)([^#]*?)(\s*(#.*)?)$/.exec(raw);
    if (!assignment) return raw;
    const key = section ? `${section}.${assignment[2]}` : assignment[2];
    if (!(key in want)) return raw;
    done.add(key);
    return `${assignment[1]}${assignment[2]}${assignment[3]}${want[key]}${assignment[5] ?? ''}`;
  });
  const missing = Object.keys(want).filter((key) => !done.has(key));
  if (missing.length) throw new Error(`supabase/config.toml no longer has ${missing.join(', ')}; update scripts/test-env.mjs before creating ${env.project}.`);
  const result = lines.join('\n');
  const working = workingPorts(toml);
  const clash = [...workingPorts(result)].filter((port) => working.has(port));
  if (env.project === 'infra' || clash.length) throw new Error(`Refusing ${env.project}: it would use infra's ${clash.length ? `ports ${clash.join(', ')}` : 'project ID'}.`);
  return result;
}

/** The repository's migrations, in order, with a hash of each file's exact contents. */
export function repositoryMigrations(directory = path.join(SOURCE, 'migrations')) {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => ({ version: name.split('_')[0], name, hash: createHash('sha256').update(readFileSync(path.join(directory, name))).digest('hex') }));
}

/** Writes the project copy: config, templates and an exact mirror of the repository's migrations. */
function writeProject(env) {
  const p = paths(env);
  mkdirSync(path.join(p.supabase, 'migrations'), { recursive: true });
  writeFileSync(path.join(p.supabase, 'config.toml'), environmentConfig(readFileSync(path.join(SOURCE, 'config.toml'), 'utf8'), env));
  rmSync(path.join(p.supabase, 'templates'), { recursive: true, force: true });
  cpSync(path.join(SOURCE, 'templates'), path.join(p.supabase, 'templates'), { recursive: true });
  const target = path.join(p.supabase, 'migrations');
  const wanted = new Set(readdirSync(path.join(SOURCE, 'migrations')).filter((name) => name.endsWith('.sql')));
  for (const name of readdirSync(target)) if (!wanted.has(name)) unlinkSync(path.join(target, name));
  for (const name of wanted) copyFileSync(path.join(SOURCE, 'migrations', name), path.join(target, name));
}

// ---------------------------------------------------------------------------------------------
// Commands underneath

/**
 * Runs the repository's own Supabase CLI on this environment's project copy. Its output is kept back
 * (it prints the stack's keys) and shown only when the command fails, without key values.
 */
function supabase(env, args, { quiet = false } = {}) {
  const result = spawnSync(process.execPath, [SUPABASE_JS, ...args, '--workdir', paths(env).home], {
    cwd: paths(env).home, encoding: 'utf8', stdio: 'pipe', maxBuffer: 64 * 1024 * 1024,
  });
  if (!quiet && result.status !== 0) {
    const text = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.split(/\r?\n/).filter((line) => line.trim() && !line.trim().startsWith('{'));
    console.error(text.slice(-30).join('\n'));
  }
  return result;
}

function docker(args) {
  return spawnSync('docker', args, { encoding: 'utf8' });
}

function databaseRunning(env) {
  const result = docker(['inspect', '-f', '{{.State.Running}}', `supabase_db_${env.project}`]);
  return result.status === 0 ? result.stdout.trim() === 'true' : null; // null: never created
}

function psql(env, sql) {
  const result = docker(['exec', `supabase_db_${env.project}`, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-tA', '-c', sql]);
  if (result.status !== 0) throw new Error(`Could not read ${env.project}'s database: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

/** The applied migration history, and a fingerprint of exactly what was recorded for it. */
function appliedHistory(env) {
  const exists = psql(env, "select to_regclass('supabase_migrations.schema_migrations') is not null");
  if (exists !== 't') return { versions: [], fingerprint: 'empty' };
  const versions = psql(env, 'select version from supabase_migrations.schema_migrations order by version').split(/\r?\n/).filter(Boolean);
  const fingerprint = psql(env, "select md5(coalesce(string_agg(version || ':' || coalesce(name, '') || ':' || md5(coalesce(array_to_string(statements, chr(10)), '')), ',' order by version), ''))  from supabase_migrations.schema_migrations");
  return { versions, fingerprint };
}

const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function gitHead() {
  const result = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' });
  return result.status === 0 ? result.stdout.trim() : null;
}

// ---------------------------------------------------------------------------------------------
// Drift

/**
 * Compares the database's recorded history with the repository. `state.applied` is the hash of each
 * migration file as it was when this tool applied it, and `state.fingerprint` what the database had
 * recorded right after; a database whose history changed since (someone else migrated or reset it)
 * no longer matches and is not trusted.
 */
export function compareHistory({ versions, fingerprint }, repository, state) {
  const byVersion = new Map(repository.map((migration) => [migration.version, migration]));
  const applied = new Set(versions);
  const problems = [];
  if (!state || state.fingerprint !== fingerprint) problems.push('its migration history was changed outside scripts/test-env.mjs (or was never recorded by it)');
  const removed = versions.filter((version) => !byVersion.has(version));
  if (removed.length) problems.push(`it has ${removed.length} migration(s) this checkout does not (another branch?): ${removed.slice(0, 5).join(', ')}${removed.length > 5 ? ', …' : ''}`);
  const changed = versions.filter((version) => byVersion.has(version) && state?.applied?.[version] && state.applied[version] !== byVersion.get(version).hash);
  if (changed.length) problems.push(`${changed.length} applied migration file(s) changed since they were applied: ${changed.slice(0, 5).map((version) => byVersion.get(version).name).join(', ')}`);
  const latest = versions.at(-1) ?? '';
  const pending = repository.filter((migration) => !applied.has(migration.version));
  const outOfOrder = pending.filter((migration) => migration.version < latest);
  if (outOfOrder.length) problems.push(`${outOfOrder.length} migration(s) are older than the newest applied one and cannot be applied in order: ${outOfOrder.slice(0, 5).map((migration) => migration.name).join(', ')}`);
  return { pending, problems };
}

// ---------------------------------------------------------------------------------------------
// Locks

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

/**
 * One holder at a time. The lock names the process that holds it; a lock whose process has gone
 * (a run killed part way) is recovered and the recovery is said out loud. With --wait a busy
 * environment is waited for instead of refused.
 */
async function acquire(env, purpose, { wait = 0 } = {}) {
  const file = paths(env).lock;
  mkdirSync(path.dirname(file), { recursive: true });
  const lock = { pid: process.pid, host: os.hostname(), token: randomBytes(24).toString('hex'), owner: process.env.GOLD_TEST_OWNER ?? `pid ${process.pid}`, purpose, since: new Date().toISOString() };
  const deadline = Date.now() + wait * 1000;
  for (;;) {
    try {
      const fd = openSync(file, 'wx');
      writeFileSync(fd, `${JSON.stringify(lock, null, 2)}\n`);
      closeSync(fd);
      const release = () => {
        try { if (readJson(file)?.token === lock.token) unlinkSync(file); } catch { /* already gone */ }
      };
      process.on('exit', release);
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => { release(); process.exit(130); });
      return { ...lock, release };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let holder = null;
      try { holder = readJson(file); } catch { /* half-written: treat as held for a moment */ }
      if (holder && holder.host === os.hostname() && !alive(holder.pid)) {
        console.log(`${env.project}: recovered a stale lock left by ${holder.owner} (${holder.purpose}, since ${holder.since}); its process has ended.`);
        try { unlinkSync(file); } catch { /* someone else recovered it first */ }
        continue;
      }
      if (Date.now() < deadline) { await new Promise((resolve) => setTimeout(resolve, 2000)); continue; }
      const who = holder ? `${holder.owner} (${holder.purpose}, since ${holder.since})` : 'another process';
      throw new Error(`${env.project} is in use by ${who}. Wait for it, pass --wait <seconds>, or use the other environment.`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Environment lifecycle

function credentials(env) {
  const result = supabase(env, ['status', '-o', 'json'], { quiet: true });
  if (result.status !== 0) throw new Error(`${env.project} is not running: ${result.stderr.trim().split('\n').at(-1)}`);
  const status = JSON.parse(result.stdout.slice(result.stdout.indexOf('{')));
  const ports = portsFor(env.base);
  const api = `http://127.0.0.1:${ports.api}`;
  const database = `postgresql://postgres:postgres@127.0.0.1:${ports.db}/postgres`;
  // Isolation: what the stack reports must be exactly this environment's own loopback ports.
  if (status.API_URL !== api || status.DB_URL !== database) throw new Error(`${env.project} reports ${status.API_URL} and ${status.DB_URL.replace(/:[^:@/]+@/, ':***@')}, not its own ports; refusing it.`);
  const values = {
    GOLD_TEST_STACK: 'disposable',
    GOLD_TEST_ENV: env.project,
    SUPABASE_URL: api,
    SUPABASE_DB_URL: database,
    DATABASE_URL: database,
    SUPABASE_ANON_KEY: status.ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
    SUPABASE_MAIL_URL: status.MAILPIT_URL ?? status.INBUCKET_URL ?? `http://127.0.0.1:${ports.mail}`,
    NEXT_PUBLIC_SUPABASE_URL: api,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: status.PUBLISHABLE_KEY ?? status.ANON_KEY,
  };
  for (const [key, value] of Object.entries(values)) if (!value) throw new Error(`${env.project}'s status has no value for ${key}.`);
  writeFileSync(paths(env).env, `${Object.entries(values).map(([key, value]) => `${key}=${value}`).join('\n')}\n`);
  return values;
}

function recordHistory(env, repository) {
  const history = appliedHistory(env);
  const byVersion = new Map(repository.map((migration) => [migration.version, migration.hash]));
  const previous = readJson(paths(env).state)?.applied ?? {};
  writeJson(paths(env).state, {
    project: env.project,
    ports: portsFor(env.base),
    fingerprint: history.fingerprint,
    applied: Object.fromEntries(history.versions.map((version) => [version, previous[version] ?? byVersion.get(version) ?? null])),
    syncedAt: new Date().toISOString(),
    gitHead: gitHead(),
  });
  return history;
}

function timed(label, work) {
  const started = Date.now();
  const result = work();
  console.log(`${label} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  return result;
}

function volumeExists(env) {
  return docker(['volume', 'inspect', `supabase_db_${env.project}`]).status === 0;
}

/** Starts the stack's containers; the first start of a new volume applies every migration. */
function startContainers(env) {
  writeProject(env);
  if (databaseRunning(env) === true) return;
  const fresh = !volumeExists(env);
  const result = timed(fresh ? `${env.project}: created and migrated` : `${env.project}: started`, () => supabase(env, ['start', '-x', EXCLUDED.join(',')]));
  if (result.status !== 0) throw new Error(`supabase start failed for ${env.project}.`);
}

function start(env) {
  const p = paths(env);
  const adopted = !existsSync(p.state) && volumeExists(env);
  if (adopted) {
    // A database this tool did not record: its history cannot be trusted, so it is not used.
    throw new Error(`${env.project} has a database with no record of how it was migrated. Rebuild it from every migration: pnpm env:rebuild ${env === ENVIRONMENTS.db ? 'db' : 'browser'}`);
  }
  startContainers(env);
  if (!existsSync(p.state)) {
    const repository = repositoryMigrations();
    const history = recordHistory(env, repository);
    if (history.versions.join() !== repository.map((migration) => migration.version).join()) throw new Error(`${env.project} started, but its applied migrations do not match the repository's.`);
  }
  return credentials(env);
}

function sync(env) {
  const repository = repositoryMigrations();
  const { pending, problems } = compareHistory(appliedHistory(env), repository, readJson(paths(env).state));
  if (problems.length) {
    throw new Error(`${env.project} cannot be brought up to date, because ${problems.join('; and ')}.\nRebuild it from every migration with: pnpm env:rebuild ${env === ENVIRONMENTS.db ? 'db' : 'browser'}`);
  }
  if (!pending.length) {
    console.log(`${env.project}: migrations up to date (${repository.length}).`);
    return;
  }
  writeProject(env);
  console.log(`${env.project}: applying ${pending.length} migration(s): ${pending.map((migration) => migration.name).join(', ')}`);
  const result = timed(`${env.project}: migrated`, () => supabase(env, ['migration', 'up', '--local']));
  if (result.status !== 0) throw new Error(`supabase migration up failed for ${env.project}; nothing was recorded as applied by this tool.`);
  const history = recordHistory(env, repository);
  const missing = repository.filter((migration) => !history.versions.includes(migration.version));
  if (missing.length) throw new Error(`${env.project} still lacks ${missing.map((migration) => migration.name).join(', ')} after migrating.`);
}

function rebuild(env) {
  startContainers(env);
  const result = timed(`${env.project}: rebuilt from every migration`, () => supabase(env, ['db', 'reset', '--local', '--no-seed', '--yes']));
  if (result.status !== 0) throw new Error(`supabase db reset failed for ${env.project}.`);
  // Recorded fresh: every applied file is the repository's file as it is now.
  rmSync(paths(env).state, { force: true });
  const repository = repositoryMigrations();
  const history = recordHistory(env, repository);
  if (history.versions.join() !== repository.map((migration) => migration.version).join()) throw new Error(`${env.project} was rebuilt, but its applied migrations do not match the repository's.`);
  credentials(env);
  // Fixture records describe businesses that no longer exist.
  rmSync(paths(env).fixtures, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------------------------
// The browser environment's test server

function blankedSecrets() {
  const names = new Set(Object.keys(process.env).filter((name) => SECRET_NAME.test(name)));
  for (const file of ['.env.local', '.env', '.env.development', '.env.development.local']) {
    const full = path.join(WEB, file);
    if (!existsSync(full)) continue;
    for (const line of readFileSync(full, 'utf8').split(/\r?\n/)) {
      const name = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/.exec(line)?.[1];
      if (name && SECRET_NAME.test(name)) names.add(name);
    }
  }
  names.delete('E2E_INSTANCE_TOKEN');
  return Object.fromEntries([...names].map((name) => [name, '']));
}

async function identity(base, token) {
  try {
    const response = await fetch(new URL('/api/e2e/instance', base), { headers: { 'x-e2e-instance-token': token }, redirect: 'manual', signal: AbortSignal.timeout(60_000) });
    return response.status === 200 ? await response.json() : null;
  } catch {
    return null;
  }
}

async function serverState(env, stack) {
  const server = readJson(paths(env).server);
  if (!server || !alive(server.pid)) return null;
  const answer = await identity(server.base, server.token);
  return answer && answer.supabaseUrl === stack.SUPABASE_URL && answer.providerSecrets.length === 0 ? server : null;
}

function stopServer(env) {
  const server = readJson(paths(env).server);
  if (server && alive(server.pid)) {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    else try { process.kill(-server.pid, 'SIGTERM'); } catch { /* gone */ }
    console.log(`${env.project}: test server stopped.`);
  }
  rmSync(paths(env).server, { force: true });
}

async function ensureServer(env, stack) {
  const running = await serverState(env, stack);
  if (running) {
    console.log(`${env.project}: reusing the test server at ${running.base}.`);
    return running;
  }
  stopServer(env);
  const base = `http://localhost:${env.app}`;
  const token = randomBytes(32).toString('hex');
  const distDir = 'build/next-test-browser';
  const serverEnv = {
    ...process.env,
    ...stack,
    ...blankedSecrets(),
    E2E_INSTANCE_TOKEN: token,
    GOLD_NEXT_DIST_DIR: distDir,
    // Anything the app would call over the network stays on this machine and answers nothing.
    GOLD_API_URL: `http://127.0.0.1:${env.unusedApi}`,
    ASSISTANT_API_URL: `http://127.0.0.1:${env.unusedApi}`,
    NODE_ENV: 'development',
  };
  const log = openSync(paths(env).serverLog, 'w');
  const next = createRequire(path.join(WEB, 'package.json')).resolve('next/dist/bin/next');
  const child = spawn(process.execPath, [next, 'dev', '--port', String(env.app)], { cwd: WEB, env: serverEnv, detached: true, stdio: ['ignore', log, log], windowsHide: true });
  child.unref();
  writeJson(paths(env).server, { pid: child.pid, base, token, distDir, startedAt: new Date().toISOString() });
  const started = Date.now();
  while (Date.now() - started < 240_000) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (!alive(child.pid)) throw new Error(`The test server exited; see ${path.relative(ROOT, paths(env).serverLog)}.`);
    const answer = await identity(base, token);
    if (answer) {
      if (answer.supabaseUrl !== stack.SUPABASE_URL || answer.providerSecrets.length) {
        stopServer(env);
        throw new Error(`The test server did not come up isolated (Supabase ${answer.supabaseUrl}; provider secrets: ${answer.providerSecrets.join(', ') || 'none'}).`);
      }
      console.log(`${env.project}: test server ready at ${base} in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
      return readJson(paths(env).server);
    }
  }
  stopServer(env);
  throw new Error(`The test server did not answer within 4 minutes; see ${path.relative(ROOT, paths(env).serverLog)}.`);
}

// ---------------------------------------------------------------------------------------------
// Entry point

function parse(argv) {
  const separator = argv.indexOf('--');
  const own = separator === -1 ? argv : argv.slice(0, separator);
  const command = separator === -1 ? [] : argv.slice(separator + 1);
  const [verb, ...rest] = own;
  const options = { wait: 0 };
  const positional = [];
  for (let index = 0; index < rest.length; index++) {
    if (rest[index] === '--wait') options.wait = Number(rest[++index] ?? 600);
    else positional.push(rest[index]);
  }
  return { verb, positional, options, command };
}

function pick(name) {
  const env = ENVIRONMENTS[name];
  if (!env) throw new Error(`Name the environment: db or browser (not "${name ?? ''}").`);
  return env;
}

async function status(names) {
  const repository = repositoryMigrations();
  for (const name of names) {
    const env = ENVIRONMENTS[name];
    const p = paths(env);
    const running = databaseRunning(env);
    const lines = [`${env.project} (${name}): ${running === null ? 'not created' : running ? 'running' : 'stopped'}; API ${portsFor(env.base).api}, database ${portsFor(env.base).db}`];
    if (running) {
      const { pending, problems } = compareHistory(appliedHistory(env), repository, readJson(p.state));
      lines.push(problems.length ? `  migrations: DRIFT — ${problems.join('; ')}` : `  migrations: ${repository.length - pending.length}/${repository.length} applied${pending.length ? `; ${pending.length} pending (sync applies them)` : ''}`);
    }
    const lock = readJson(p.lock);
    lines.push(lock ? `  held by ${lock.owner} (${lock.purpose}, since ${lock.since})${alive(lock.pid) ? '' : ' — stale, recovered on next use'}` : '  free');
    if (env.app) {
      const server = readJson(p.server);
      lines.push(server && alive(server.pid) ? `  test server: ${server.base} (pid ${server.pid})` : '  test server: not running');
    }
    console.log(lines.join('\n'));
  }
}

async function main() {
  const { verb, positional, options, command } = parse(process.argv.slice(2));
  switch (verb) {
    case 'status':
      return status(positional.length ? positional.map((name) => (pick(name), name)) : Object.keys(ENVIRONMENTS));
    case 'up': {
      const env = pick(positional[0]);
      const lock = await acquire(env, 'up', options);
      try { start(env); sync(env); } finally { lock.release(); }
      return status([positional[0]]);
    }
    case 'sync': {
      const env = pick(positional[0]);
      const lock = await acquire(env, 'sync', options);
      try { if (databaseRunning(env) !== true) start(env); sync(env); } finally { lock.release(); }
      return;
    }
    case 'rebuild': {
      const env = pick(positional[0]);
      const lock = await acquire(env, 'rebuild', options);
      try { rebuild(env); } finally { lock.release(); }
      return;
    }
    case 'down': {
      const env = pick(positional[0]);
      const lock = await acquire(env, 'down', options);
      try {
        if (env.app) stopServer(env);
        if (databaseRunning(env)) timed(`${env.project}: stopped (data kept)`, () => supabase(env, ['stop']));
      } finally { lock.release(); }
      return;
    }
    case 'server': {
      const env = ENVIRONMENTS.browser;
      const action = positional[0] ?? 'status';
      if (action === 'stop') return stopServer(env);
      if (action === 'status') return status(['browser']);
      if (action !== 'start') throw new Error('server takes start, stop or status.');
      const lock = await acquire(env, 'server start', options);
      try {
        const stack = databaseRunning(env) === true ? credentials(env) : start(env);
        await ensureServer(env, stack);
      } finally { lock.release(); }
      return;
    }
    case 'types': {
      const env = ENVIRONMENTS.db;
      const lock = await acquire(env, 'types', options);
      try {
        if (databaseRunning(env) !== true) start(env);
        sync(env);
        const result = spawnSync(process.execPath, [SUPABASE_JS, 'gen', 'types', 'typescript', '--local', '--workdir', paths(env).home], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        if (result.status !== 0 || !result.stdout.includes('export type Database')) throw new Error(`Type generation failed: ${result.stderr.trim()}`);
        writeFileSync(path.join(WEB, 'lib', 'db', 'database.types.ts'), result.stdout);
        console.log('apps/web/lib/db/database.types.ts regenerated from gold_test_db.');
      } finally { lock.release(); }
      return;
    }
    case 'run': {
      const name = positional[0];
      const env = pick(name);
      if (!command.length) throw new Error(`Name the command after --, for example: pnpm env:run ${name} -- pnpm test:db`);
      const lock = await acquire(env, command.join(' ').slice(0, 120), options);
      let code = 1;
      try {
        const stack = databaseRunning(env) === true ? credentials(env) : start(env);
        sync(env);
        const extra = { GOLD_TEST_ENV_LOCK: lock.token };
        if (env.app) {
          const server = await ensureServer(env, stack);
          Object.assign(extra, blankedSecrets(), { E2E_BASE_URL: server.base, E2E_INSTANCE_TOKEN: server.token, E2E_FIXTURE_ROOT: paths(env).fixtures });
        }
        const started = Date.now();
        console.log(`\n> ${command.join(' ')}   [${env.project}]`);
        code = await new Promise((resolve) => {
          const child = spawn(command.join(' '), { cwd: process.cwd(), stdio: 'inherit', shell: true, env: { ...process.env, ...stack, ...extra } });
          child.on('exit', (exitCode) => resolve(exitCode ?? 1));
        });
        console.log(`\n${env.project}: command finished with ${code} in ${((Date.now() - started) / 1000).toFixed(1)}s.`);
      } finally { lock.release(); }
      process.exitCode = code;
      return;
    }
    default:
      console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(0, 14).join('\n').replaceAll('// ', '').replaceAll('//', ''));
      process.exitCode = verb ? 2 : 0;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`\n${error.message}`);
    process.exit(1);
  });
}
