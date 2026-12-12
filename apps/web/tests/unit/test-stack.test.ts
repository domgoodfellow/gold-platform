import { describe, expect, it } from 'vitest';
import { loadTestStack, testStackProblems } from '@/tests/support/test-stack';

// Placeholder keys: the check never reads them, only whether they are set.
const working = {
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_DB_URL: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  SUPABASE_ANON_KEY: 'working-anon',
  SUPABASE_SERVICE_ROLE_KEY: 'working-service',
};
const disposable = {
  SUPABASE_URL: 'http://127.0.0.1:55321',
  SUPABASE_DB_URL: 'postgresql://postgres:postgres@127.0.0.1:55322/postgres',
  SUPABASE_ANON_KEY: 'disposable-anon',
  SUPABASE_SERVICE_ROLE_KEY: 'disposable-service',
};

describe('a test run talks to one stack, decided before any connection', () => {
  it('uses .env.test whole when the run names no stack', () => {
    expect(testStackProblems({}, working)).toEqual([]);
    const env: Record<string, string | undefined> = {};
    loadTestStack('tests', env, working);
    expect(env).toEqual(working);
  });

  it('uses the run’s own stack whole and reads nothing from .env.test', () => {
    expect(testStackProblems(disposable, working)).toEqual([]);
    const env: Record<string, string | undefined> = { ...disposable };
    loadTestStack('tests', env, { ...working, EXTRA: 'from-file' });
    expect(env).toEqual(disposable);
  });

  it('refuses a partly named stack, the way one run reached infra', () => {
    // The API named for the disposable stack, the database address left to .env.test.
    const partial: Record<string, string | undefined> = { ...disposable, SUPABASE_DB_URL: undefined };
    const problems = testStackProblems(partial, working).join('\n');
    expect(problems).toMatch(/SUPABASE_DB_URL is not set for this run while SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY are/);
    expect(() => loadTestStack('tests', { ...partial }, working)).toThrow(/Refusing to run tests/);
    expect(testStackProblems({ SUPABASE_DB_URL: disposable.SUPABASE_DB_URL }, working)).toHaveLength(1);
  });

  it('refuses a declared disposable run that names nothing, or names the working stack', () => {
    expect(testStackProblems({ GOLD_TEST_STACK: 'disposable' }, working).join('\n')).toMatch(/not set for this run/);
    const named = testStackProblems({ ...working, GOLD_TEST_STACK: 'disposable' }, working).join('\n');
    expect(named).toMatch(/SUPABASE_URL is the working stack/);
    expect(named).toMatch(/SUPABASE_DB_URL is the working database/);
    expect(testStackProblems({ ...disposable, SUPABASE_DB_URL: working.SUPABASE_DB_URL, GOLD_TEST_STACK: 'disposable' }, working).join('\n')).toMatch(/working database/);
    expect(testStackProblems({ ...disposable, GOLD_TEST_STACK: 'disposable' }, working)).toEqual([]);
  });

  it('treats localhost and 127.0.0.1 as the same address', () => {
    const renamed = { ...working, SUPABASE_DB_URL: 'postgresql://postgres:postgres@localhost:54322/postgres', GOLD_TEST_STACK: 'disposable' };
    expect(testStackProblems(renamed, working).join('\n')).toMatch(/working database/);
  });

  it('refuses a DATABASE_URL that disagrees, a hosted address and an unknown declaration', () => {
    expect(testStackProblems({ ...disposable, DATABASE_URL: working.SUPABASE_DB_URL }, working).join('\n')).toMatch(/different databases/);
    expect(testStackProblems({ ...disposable, SUPABASE_URL: 'https://project.supabase.co' }, working).join('\n')).toMatch(/SUPABASE_URL is not on this machine/);
    expect(testStackProblems({ GOLD_TEST_STACK: 'infra' }, working).join('\n')).toMatch(/not recognised/);
  });
});
