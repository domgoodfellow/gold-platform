import { describe, expect, it } from 'vitest';
import { loadTestStack, needsDatabase, stackValue, testStackProblems, workingStackFrom } from '@/tests/support/test-stack';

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
const declared = { ...disposable, GOLD_TEST_STACK: 'disposable' };
// The repository's own project, as supabase/config.toml declares it.
const infra = { api: '54321', database: '54322', mail: '54324' };
const local = { working: infra, ci: false };

describe('a database test run resolves a declared disposable target before any connection', () => {
  it('refuses a run that names nothing, rather than falling back to the working stack in .env.test', () => {
    const problems = testStackProblems({}, working, local).join('\n');
    expect(problems).toMatch(/\.env\.test names a stack it does not declare disposable/);
    expect(problems).toMatch(/SUPABASE_URL is the working stack/);
    const env: Record<string, string | undefined> = {};
    expect(() => loadTestStack('database tests', env, working, local)).toThrow(/Refusing to run database tests[\s\S]*GOLD_TEST_STACK=disposable/);
    expect(env).toEqual({});
  });

  it('refuses a run with no target anywhere', () => {
    expect(testStackProblems({}, {}, local)).toEqual(['No test stack is named for this run.']);
    expect(() => loadTestStack('database tests', {}, {}, local)).toThrow(/No test stack is named/);
  });

  it('refuses a local stack that is named but not declared disposable', () => {
    expect(testStackProblems(disposable, working, local).join('\n')).toMatch(/does not declare GOLD_TEST_STACK=disposable; a local address alone/);
  });

  it('uses the run’s own declared stack whole and reads nothing from .env.test', () => {
    expect(testStackProblems(declared, working, local)).toEqual([]);
    const env: Record<string, string | undefined> = { ...declared };
    loadTestStack('database tests', env, { ...working, EXTRA: 'from-file' }, local);
    expect(env).toEqual(declared);
  });

  it('uses .env.test whole only when the file itself declares its stack disposable', () => {
    const file = { ...disposable, GOLD_TEST_STACK: 'disposable', EXTRA: 'from-file' };
    expect(testStackProblems({}, file, local)).toEqual([]);
    const env: Record<string, string | undefined> = {};
    loadTestStack('database tests', env, file, local);
    expect(env).toEqual(file);
    expect(testStackProblems({}, { ...disposable, GOLD_TEST_STACK: 'disposable', SUPABASE_ANON_KEY: '' }, local).join('\n')).toMatch(/\.env\.test is missing SUPABASE_ANON_KEY/);
  });

  it('refuses the working stack even when it is declared disposable, wherever it is named', () => {
    const named = testStackProblems({ ...working, GOLD_TEST_STACK: 'disposable' }, {}, local).join('\n');
    expect(named).toMatch(/SUPABASE_URL is the working stack \(supabase\/config\.toml\)/);
    expect(named).toMatch(/SUPABASE_DB_URL is the working database \(supabase\/config\.toml\)/);
    const inFile = testStackProblems({}, { ...working, GOLD_TEST_STACK: 'disposable' }, local).join('\n');
    expect(inFile).toMatch(/SUPABASE_DB_URL is the working database/);
    // One working port is enough to refuse: the API of one stack with the database of another.
    expect(testStackProblems({ ...declared, SUPABASE_DB_URL: working.SUPABASE_DB_URL }, {}, local).join('\n')).toMatch(/working database/);
    expect(testStackProblems({ ...declared, SUPABASE_MAIL_URL: 'http://127.0.0.1:54324' }, {}, local).join('\n')).toMatch(/working stack's mail/);
  });

  it('accepts the repository’s own ports only on CI, whose runner starts that project fresh', () => {
    expect(testStackProblems({}, { ...working, GOLD_TEST_STACK: 'disposable' }, { working: infra, ci: true })).toEqual([]);
    // CI still needs the declaration: a plain .env.test is refused there too.
    expect(testStackProblems({}, working, { working: infra, ci: true }).join('\n')).toMatch(/does not declare disposable/);
  });

  it('refuses a partly named stack, the way one run reached infra', () => {
    const partial: Record<string, string | undefined> = { ...declared, SUPABASE_DB_URL: undefined };
    const problems = testStackProblems(partial, working, local).join('\n');
    expect(problems).toMatch(/SUPABASE_DB_URL is not set for this run while SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY are/);
    expect(() => loadTestStack('database tests', { ...partial }, working, local)).toThrow(/Refusing to run database tests/);
    expect(testStackProblems({ GOLD_TEST_STACK: 'disposable' }, working, local).join('\n')).toMatch(/not set for this run/);
  });

  it('resolves the same declared .env.test again in the same process, as the next database file does', () => {
    const file = { ...disposable, GOLD_TEST_STACK: 'disposable' };
    const env: Record<string, string | undefined> = {};
    loadTestStack('database tests', env, file, local);
    expect(() => loadTestStack('database tests', env, file, local)).not.toThrow();
    expect(env).toEqual(file);
  });

  it('refuses a declared run that names an undeclared .env.test stack, and treats localhost as 127.0.0.1', () => {
    const elsewhere = { ...disposable, SUPABASE_URL: 'http://127.0.0.1:58321', SUPABASE_DB_URL: 'postgresql://postgres:postgres@127.0.0.1:58322/postgres' };
    expect(testStackProblems({ ...elsewhere, GOLD_TEST_STACK: 'disposable' }, elsewhere, local).join('\n')).toMatch(/SUPABASE_URL is the working stack named in \.env\.test/);
    const renamed = { ...declared, SUPABASE_DB_URL: 'postgresql://postgres:postgres@localhost:54322/postgres' };
    expect(testStackProblems(renamed, {}, local).join('\n')).toMatch(/working database/);
  });

  it('refuses conflicting addresses: a DATABASE_URL, a public URL, a shared port, a hosted address, an unknown declaration', () => {
    expect(testStackProblems({ ...declared, DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:57322/postgres' }, {}, local).join('\n')).toMatch(/different databases/);
    expect(testStackProblems({ ...declared, NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:57321' }, {}, local).join('\n')).toMatch(/name different stacks/);
    expect(testStackProblems({ ...declared, SUPABASE_DB_URL: 'postgresql://postgres:postgres@127.0.0.1:55321/postgres' }, {}, local).join('\n')).toMatch(/same port/);
    expect(testStackProblems({ ...declared, SUPABASE_URL: 'https://project.supabase.co' }, {}, local).join('\n')).toMatch(/SUPABASE_URL is not on this machine/);
    expect(testStackProblems({ GOLD_TEST_STACK: 'infra' }, {}, local).join('\n')).toMatch(/not recognised/);
    // A DATABASE_URL left in the shell cannot redirect a target that .env.test supplied.
    const file = { ...disposable, GOLD_TEST_STACK: 'disposable' };
    expect(testStackProblems({ DATABASE_URL: working.SUPABASE_DB_URL }, file, local).join('\n')).toMatch(/different databases/);
  });

  it('names variables in its messages, never their values', () => {
    const message = (() => {
      try {
        loadTestStack('database tests', { ...working, GOLD_TEST_STACK: 'disposable' }, {}, local);
        return '';
      } catch (error) {
        return (error as Error).message;
      }
    })();
    expect(message).toMatch(/Refusing to run database tests/);
    for (const value of Object.values(working)) expect(message).not.toContain(value);
    expect(message).not.toContain('postgres:postgres');
  });
});

describe('which files need a target, and where the working stack is', () => {
  const manifest = {
    categories: { unit: { requires: 'none' }, 'database-integration': { requires: 'database' }, 'provider-contract': { requires: 'sandbox-credentials' } },
    files: {
      'apps/web/tests/unit/a.test.ts': { category: 'unit' },
      'apps/web/tests/integration/database/b.test.ts': { category: 'database-integration' },
      'apps/web/tests/provider-contract/c.test.ts': { category: 'provider-contract' },
    },
  };
  const root = new URL('../../../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');

  it('follows the manifest, and fails closed for an unclassified file or no file', () => {
    expect(needsDatabase(`${root}apps/web/tests/unit/a.test.ts`, manifest)).toBe(false);
    expect(needsDatabase(`${root}apps/web/tests/provider-contract/c.test.ts`, manifest)).toBe(false);
    expect(needsDatabase(`${root}apps/web/tests/integration/database/b.test.ts`, manifest)).toBe(true);
    expect(needsDatabase(`${root}apps/web/tests/integration/database/unlisted.test.ts`, manifest)).toBe(true);
    expect(needsDatabase(undefined, manifest)).toBe(true);
  });

  it('reads the working stack’s API, database and mail ports from config.toml', () => {
    const toml = ['project_id = "infra"', '[api]', 'enabled = true', 'port = 54321', '[api.tls]', 'enabled = false', '[db]', 'port = 54322', 'shadow_port = 54320', '[db.pooler]', 'port = 54329', '[local_smtp]', 'port = 54324'].join('\n');
    expect(workingStackFrom(toml)).toEqual(infra);
  });

  it('gives a helper no default address when no target was resolved', () => {
    const saved = process.env.SUPABASE_DB_URL;
    delete process.env.SUPABASE_DB_URL;
    try {
      expect(() => stackValue('SUPABASE_DB_URL')).toThrow(/no database test target was resolved/);
    } finally {
      if (saved !== undefined) process.env.SUPABASE_DB_URL = saved;
    }
  });
});
