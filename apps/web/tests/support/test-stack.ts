import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'dotenv';

/**
 * Which local Supabase stack a database-backed test run talks to, decided once for every runner
 * (Vitest's setup file for database files, the browser harness's environment guard), before any
 * database or server is contacted.
 *
 * A database test never infers its target. The target must be declared disposable, in one of two
 * places, and supplied whole from that place:
 *
 * - the run's own environment: `GOLD_TEST_STACK=disposable` with every stack variable; or
 * - the root `.env.test`, when the run names none of it and the file itself says
 *   `GOLD_TEST_STACK=disposable` (what CI writes for the fresh stack it has just started).
 *
 * The owner's working stack is the repository's own Supabase project (`supabase/config.toml`,
 * project `infra`). Its API, database and mail ports are refused even when declared disposable,
 * except on CI (`CI=true`), whose runner starts that project fresh for each job. A local address is
 * not by itself proof that a database is disposable, so nothing is accepted without the declaration.
 * Messages name variables, never their values.
 */
type Env = Record<string, string | undefined>;

export const STACK_KEYS = ['SUPABASE_URL', 'SUPABASE_DB_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
export const DISPOSABLE = 'disposable';
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const REPO_ROOT = path.join(__dirname, '..', '..', '..', '..');
export const ENV_TEST_PATH = path.join(REPO_ROOT, '.env.test');
export const SUPABASE_CONFIG_PATH = path.join(REPO_ROOT, 'supabase', 'config.toml');
/** Where `scripts/test-env.mjs` keeps gold_test_db and gold_test_browser (ignored by git). */
export const TEST_ENV_HOME = path.join(REPO_ROOT, '.artifacts', 'test-env');

/** The protected working stack's ports, as `supabase/config.toml` declares them. */
export type WorkingStack = { api: string | null; database: string | null; mail: string | null };

export const HOW_TO_SELECT =
  'Database tests run only on a disposable stack. Run them through `pnpm env:run db -- <command>` '
  + '(browser tests: `pnpm env:run browser -- <command>`), which starts, migrates and holds a reusable '
  + 'test environment (docs/testing.md, "Test environments"). For another disposable stack with its own '
  + `project ID and ports, set GOLD_TEST_STACK=disposable with ${STACK_KEYS.join(', ')} (and DATABASE_URL, `
  + 'SUPABASE_MAIL_URL where used) for that stack. Tests that need no database run without one.';

const present = (value: string | undefined): value is string => typeof value === 'string' && value !== '';

function endpoint(value: string | undefined): string | null {
  if (!present(value)) return null;
  try {
    const url = new URL(value);
    const port = url.port || (url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : '');
    return `${url.hostname === 'localhost' || url.hostname === '[::1]' || url.hostname === '::1' ? '127.0.0.1' : url.hostname}:${port}`;
  } catch {
    return null;
  }
}

function isLocal(value: string): boolean {
  try {
    return LOOPBACK.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

const portOnly = (value: string | null) => (value ? value.slice(value.lastIndexOf(':') + 1) : null);

/** Reads the `port` of `[api]`, `[db]` and `[local_smtp]` from a Supabase `config.toml`. */
export function workingStackFrom(toml: string): WorkingStack {
  const ports: Record<string, string> = {};
  let section = '';
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header) {
      section = header[1];
      continue;
    }
    const port = /^port\s*=\s*(\d+)/.exec(line);
    if (port && ['api', 'db', 'local_smtp', 'inbucket'].includes(section) && !ports[section]) ports[section] = port[1];
  }
  return { api: ports.api ?? null, database: ports.db ?? null, mail: ports.local_smtp ?? ports.inbucket ?? null };
}

export function readWorkingStack(file = SUPABASE_CONFIG_PATH): WorkingStack {
  return existsSync(file) ? workingStackFrom(readFileSync(file, 'utf8')) : { api: null, database: null, mail: null };
}

export type TargetOptions = { working?: WorkingStack; ci?: boolean; home?: string };

/**
 * Problems with the target a database-backed run would resolve to. `shell` is the process
 * environment as started; `file` is `.env.test` as parsed (empty when there is none).
 */
export function testStackProblems(shell: Env, file: Env, options: TargetOptions = {}): string[] {
  const working = options.working ?? { api: null, database: null, mail: null };
  const problems: string[] = [];
  const fromShell = STACK_KEYS.filter((key) => present(shell[key]));
  const declared = shell.GOLD_TEST_STACK;

  if (present(declared) && declared !== DISPOSABLE) problems.push(`GOLD_TEST_STACK=${declared} is not recognised; the only value is "${DISPOSABLE}".`);
  if (present(file.GOLD_TEST_STACK) && file.GOLD_TEST_STACK !== DISPOSABLE) problems.push(`.env.test declares GOLD_TEST_STACK=${file.GOLD_TEST_STACK}, which is not recognised; the only value is "${DISPOSABLE}".`);

  // Where the whole target comes from: the run's own environment, or .env.test, never a mix.
  const fromRun = fromShell.length > 0 || present(declared);
  const source: Env = fromRun ? shell : file;
  if (fromRun) {
    if (declared !== DISPOSABLE) problems.push(`This run names ${fromShell.join(', ')} but does not declare GOLD_TEST_STACK=${DISPOSABLE}; a local address alone does not show a database is disposable.`);
    const missing = STACK_KEYS.filter((key) => !present(shell[key]));
    if (missing.length) {
      problems.push(
        `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set for this run`
        + (fromShell.length ? ` while ${fromShell.join(', ')} ${fromShell.length === 1 ? 'is' : 'are'}` : '')
        + '; set every stack variable for one stack.',
      );
    }
    // An undeclared .env.test names the working stack; a declared run must name another. (A .env.test
    // that declares itself disposable may be named: that is also what a second resolution in the same
    // process sees, after the first copied the file in.)
    if (file.GOLD_TEST_STACK !== DISPOSABLE) {
      if (endpoint(file.SUPABASE_URL) && endpoint(shell.SUPABASE_URL) === endpoint(file.SUPABASE_URL)) problems.push(`GOLD_TEST_STACK=${DISPOSABLE}, but SUPABASE_URL is the working stack named in .env.test.`);
      if (endpoint(file.SUPABASE_DB_URL) && endpoint(shell.SUPABASE_DB_URL) === endpoint(file.SUPABASE_DB_URL)) problems.push(`GOLD_TEST_STACK=${DISPOSABLE}, but SUPABASE_DB_URL is the working database named in .env.test.`);
    }
  } else if (STACK_KEYS.some((key) => present(file[key]))) {
    if (file.GOLD_TEST_STACK !== DISPOSABLE) problems.push(`No test stack is named for this run, and .env.test names a stack it does not declare disposable (the working stack).`);
    const missing = STACK_KEYS.filter((key) => !present(file[key]));
    if (missing.length) problems.push(`.env.test is missing ${missing.join(', ')}.`);
  } else {
    problems.push('No test stack is named for this run.');
  }

  // The run's own DATABASE_URL and public URL must agree with the target, whichever source it came from.
  const resolved = (key: string) => (present(shell[key]) ? shell[key] : source[key]);
  for (const key of ['SUPABASE_URL', 'SUPABASE_DB_URL', 'DATABASE_URL', 'SUPABASE_MAIL_URL', 'NEXT_PUBLIC_SUPABASE_URL']) {
    const value = resolved(key);
    if (present(value) && !isLocal(value)) problems.push(`${key} is not on this machine.`);
  }
  const api = endpoint(source.SUPABASE_URL);
  const database = endpoint(source.SUPABASE_DB_URL);
  const databaseUrl = resolved('DATABASE_URL');
  if (present(databaseUrl) && endpoint(databaseUrl) !== database) problems.push('DATABASE_URL and SUPABASE_DB_URL name different databases.');
  const publicUrl = resolved('NEXT_PUBLIC_SUPABASE_URL');
  if (present(publicUrl) && endpoint(publicUrl) !== api) problems.push('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_URL name different stacks.');
  if (api && database && api === database) problems.push('SUPABASE_URL and SUPABASE_DB_URL name the same port.');

  // The owner's working stack, wherever the target was named, unless this is CI's fresh runner.
  if (!options.ci) {
    const local = (value: string | null) => (value?.startsWith('127.0.0.1:') ? portOnly(value) : null);
    if (working.api && local(api) === working.api) problems.push('SUPABASE_URL is the working stack (supabase/config.toml); database tests never use it.');
    if (working.database && local(database) === working.database) problems.push('SUPABASE_DB_URL is the working database (supabase/config.toml); database tests never use it.');
    if (working.database && local(endpoint(databaseUrl)) === working.database) problems.push('DATABASE_URL is the working database (supabase/config.toml); database tests never use it.');
    if (working.mail && local(endpoint(resolved('SUPABASE_MAIL_URL'))) === working.mail) problems.push('SUPABASE_MAIL_URL is the working stack\'s mail (supabase/config.toml).');
  }
  return [...new Set(problems)];
}

type HeldEnvironment = { ports?: { api?: number } };
type EnvironmentLock = { token?: string; owner?: string; purpose?: string; since?: string };
const readJsonFile = <T>(file: string): T | null => {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as T : null;
  } catch {
    return null;
  }
};

/**
 * A run whose target is one of `scripts/test-env.mjs`'s environments must hold it: the environment's
 * lock names a token, and only the run started with that token (`GOLD_TEST_ENV_LOCK`, which
 * `pnpm env:run` sets) may use it. Two sessions therefore never share a test database mid-run.
 */
export function managedEnvironmentProblems(env: Env, home = TEST_ENV_HOME): string[] {
  const api = endpoint(env.SUPABASE_URL);
  if (!api || !existsSync(home)) return [];
  for (const name of readdirSync(home)) {
    const state = readJsonFile<HeldEnvironment>(path.join(home, name, 'state.json'));
    if (!state?.ports?.api || api !== `127.0.0.1:${state.ports.api}`) continue;
    const lock = readJsonFile<EnvironmentLock>(path.join(home, name, 'lock.json'));
    if (!lock?.token) return [`${name} is a shared test environment and this run does not hold it; run through \`pnpm env:run\`.`];
    if (lock.token !== env.GOLD_TEST_ENV_LOCK) return [`${name} is held by ${lock.owner ?? 'another run'} (${lock.purpose ?? 'unknown'}, since ${lock.since ?? 'unknown'}); run through \`pnpm env:run\`, which waits for it with --wait.`];
    return [];
  }
  return [];
}

/** `.env.test` as parsed, without touching the process environment. */
export function readEnvTest(file = ENV_TEST_PATH): Env {
  return existsSync(file) ? parse(readFileSync(file)) : {};
}

/**
 * Resolves a database-backed run's target into `process.env`, or throws before anything is
 * contacted. A run that named its target keeps exactly what it named; `.env.test` is copied in only
 * when the run named none and the file declares its stack disposable.
 */
export function loadTestStack(
  context: string,
  env: Env = process.env,
  file: Env = readEnvTest(),
  options: TargetOptions = { working: readWorkingStack(), ci: process.env.CI === 'true' },
): void {
  const problems = testStackProblems(env, file, options);
  const fromRun = STACK_KEYS.some((key) => present(env[key])) || present(env.GOLD_TEST_STACK);
  if (!problems.length && !options.ci) problems.push(...managedEnvironmentProblems(fromRun ? env : file, options.home));
  if (problems.length) throw new Error(`Refusing to run ${context}:\n- ${problems.join('\n- ')}\n${HOW_TO_SELECT}`);
  if (fromRun) return;
  for (const [key, value] of Object.entries(file)) {
    if (!present(env[key])) env[key] = value;
  }
}

type Manifest = { categories: Record<string, { requires?: string }>; files: Record<string, { category: string }> };

/**
 * Whether a test file needs a database, as `test-manifest.json` classifies it (`requires`). A file
 * the manifest does not know, or no file at all, is treated as needing one: the check fails closed.
 */
export function needsDatabase(testPath: string | undefined, manifest: Manifest = readManifest()): boolean {
  if (!testPath) return true;
  const relative = path.relative(REPO_ROOT, testPath).split(path.sep).join('/');
  const entry = manifest.files[relative];
  if (!entry) return true;
  const requires = manifest.categories[entry.category]?.requires;
  return requires === undefined || requires === 'database';
}

/** Whether `test-manifest.json` lists the file at all. */
export function isClassified(testPath: string | undefined, manifest: Manifest = readManifest()): boolean {
  return !!testPath && !!manifest.files[path.relative(REPO_ROOT, testPath).split(path.sep).join('/')];
}

function readManifest(): Manifest {
  return JSON.parse(readFileSync(path.join(REPO_ROOT, 'test-manifest.json'), 'utf8')) as Manifest;
}

/** A target variable a database helper needs, after `loadTestStack` resolved it; never a default. */
export function stackValue(key: 'SUPABASE_URL' | 'SUPABASE_DB_URL' | 'SUPABASE_ANON_KEY' | 'SUPABASE_SERVICE_ROLE_KEY'): string {
  const value = process.env[key];
  if (!present(value)) throw new Error(`${key} is not set: no database test target was resolved. ${HOW_TO_SELECT}`);
  return value;
}
