import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'dotenv';

/**
 * Which local Supabase stack a test run talks to, decided once for every runner.
 *
 * The root `.env.test` (written by `pnpm db:start`) names the working `infra` stack. A run may name
 * another stack — a disposable one (docs/testing.md, "For a clean database run") — by setting the
 * stack variables in its own environment. The two must never mix: a run that names the disposable
 * API but leaves the database address to `.env.test` would write fixtures straight into `infra`
 * while the app under test reads the disposable stack. So the stack comes wholly from the shell or
 * wholly from `.env.test`, and a run that declares `GOLD_TEST_STACK=disposable` must name all of it
 * itself and may not name the `.env.test` stack.
 *
 * Every check here runs before any database or server is contacted.
 */
type Env = Record<string, string | undefined>;

export const STACK_KEYS = ['SUPABASE_URL', 'SUPABASE_DB_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'] as const;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
export const ENV_TEST_PATH = path.join(__dirname, '..', '..', '..', '..', '.env.test');

const present = (value: string | undefined): value is string => typeof value === 'string' && value !== '';

function endpoint(value: string | undefined): string | null {
  if (!present(value)) return null;
  try {
    const url = new URL(value);
    return `${url.hostname === 'localhost' ? '127.0.0.1' : url.hostname}:${url.port}`;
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

/**
 * Problems with the stack a run would resolve to. `shell` is the process environment as started;
 * `file` is `.env.test` as parsed (empty when there is none).
 */
export function testStackProblems(shell: Env, file: Env): string[] {
  const problems: string[] = [];
  const fromShell = STACK_KEYS.filter((key) => present(shell[key]));
  const disposable = shell.GOLD_TEST_STACK === 'disposable';

  if (shell.GOLD_TEST_STACK && !disposable) problems.push(`GOLD_TEST_STACK=${shell.GOLD_TEST_STACK} is not recognised; the only value is "disposable".`);

  if (fromShell.length > 0 || disposable) {
    const missing = STACK_KEYS.filter((key) => !present(shell[key]));
    if (missing.length) {
      problems.push(
        `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set for this run`
        + (fromShell.length ? ` while ${fromShell.join(', ')} ${fromShell.length === 1 ? 'is' : 'are'}` : '')
        + '; set every stack variable for one stack, or none to use .env.test.',
      );
    }
  }

  const resolved = (key: string) => (present(shell[key]) ? shell[key] : file[key]);
  for (const key of ['SUPABASE_URL', 'SUPABASE_DB_URL', 'DATABASE_URL']) {
    const value = resolved(key);
    if (present(value) && !isLocal(value)) problems.push(`${key} is not on this machine.`);
  }
  const database = resolved('SUPABASE_DB_URL');
  const databaseUrl = shell.DATABASE_URL;
  if (present(databaseUrl) && endpoint(databaseUrl) !== endpoint(database)) {
    problems.push('DATABASE_URL and SUPABASE_DB_URL name different databases.');
  }

  if (disposable) {
    const working = { api: endpoint(file.SUPABASE_URL), database: endpoint(file.SUPABASE_DB_URL) };
    if (working.api && endpoint(shell.SUPABASE_URL) === working.api) problems.push('GOLD_TEST_STACK=disposable, but SUPABASE_URL is the working stack named in .env.test.');
    if (working.database && endpoint(shell.SUPABASE_DB_URL) === working.database) problems.push('GOLD_TEST_STACK=disposable, but SUPABASE_DB_URL is the working database named in .env.test.');
    if (present(shell.SUPABASE_URL) && present(shell.SUPABASE_DB_URL) && endpoint(shell.SUPABASE_URL) === endpoint(shell.SUPABASE_DB_URL)) {
      problems.push('SUPABASE_URL and SUPABASE_DB_URL name the same port.');
    }
  }
  return problems;
}

/** `.env.test` as parsed, without touching the process environment. */
export function readEnvTest(file = ENV_TEST_PATH): Env {
  return existsSync(file) ? parse(readFileSync(file)) : {};
}

/**
 * Resolves the run's stack into `process.env`, or throws before anything is contacted. A run that
 * named its stack keeps exactly what it named; `.env.test` is read only by a run that named none.
 */
export function loadTestStack(context: string, env: Env = process.env, file: Env = readEnvTest()): void {
  const problems = testStackProblems(env, file);
  if (problems.length) throw new Error(`Refusing to run ${context}:\n- ${problems.join('\n- ')}`);
  if (STACK_KEYS.some((key) => present(env[key]))) return;
  for (const [key, value] of Object.entries(file)) {
    if (!present(env[key])) env[key] = value;
  }
}
