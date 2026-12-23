import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadTestStack, managedEnvironmentProblems, workingStackFrom } from '@/tests/support/test-stack';
import { compareHistory, environmentConfig, ENVIRONMENTS, portsFor } from '../../../../scripts/test-env.mjs';

const REPO = path.join(__dirname, '..', '..', '..', '..');
const source = readFileSync(path.join(REPO, 'supabase', 'config.toml'), 'utf8');
const migration = (version: string, hash = `hash-${version}`) => ({ version, name: `${version}_change.sql`, hash });

describe('the reusable test environments are configured apart from infra', () => {
  it('gives each environment its own project ID and ports, and switches off what no test uses', () => {
    for (const env of Object.values(ENVIRONMENTS) as { project: string; base: number }[]) {
      const config = environmentConfig(source, env);
      const ports = portsFor(env.base);
      expect(config).toContain(`project_id = "${env.project}"`);
      const stack = workingStackFrom(config);
      expect(stack).toEqual({ api: String(ports.api), database: String(ports.db), mail: String(ports.mail) });
      expect(stack).not.toEqual(workingStackFrom(source));
      for (const section of ['studio', 'analytics', 'realtime', 'edge_runtime']) {
        expect(config).toMatch(new RegExp(`\\[${section}\\]\\s*\\n(?:[^\\[]*\\n)*?\\s*enabled = false`));
      }
      // Auth, storage and mail stay on: tests sign in, store files and read mail.
      expect(config).toMatch(/\[auth\]\s*\n\s*enabled = true/);
      expect(config).toMatch(/\[storage\]\s*\n\s*enabled = true/);
    }
  });

  it('refuses a copy that would reuse infra\'s ports or name, or a source it no longer recognises', () => {
    expect(() => environmentConfig(source, { project: 'gold_test_x', base: 54320 })).toThrow(/infra's ports/);
    expect(() => environmentConfig(source.replace(/\[analytics\][\s\S]*?port = \d+/, '[analytics]'), ENVIRONMENTS.db)).toThrow(/no longer has analytics/);
  });
});

describe('migration drift is found before a test environment is used', () => {
  const recorded = { fingerprint: 'f1', applied: { '1': 'hash-1', '2': 'hash-2' } };

  it('applies only newer migrations to a history it recorded itself', () => {
    const result = compareHistory({ versions: ['1', '2'], fingerprint: 'f1' }, [migration('1'), migration('2'), migration('3')], recorded);
    expect(result.problems).toEqual([]);
    expect(result.pending.map((entry: { version: string }) => entry.version)).toEqual(['3']);
  });

  it('refuses a migration file changed after it was applied', () => {
    const result = compareHistory({ versions: ['1', '2'], fingerprint: 'f1' }, [migration('1'), migration('2', 'edited')], recorded);
    expect(result.problems.join()).toMatch(/1 applied migration file\(s\) changed since they were applied: 2_change\.sql/);
  });

  it('refuses a database migrated from another branch', () => {
    const result = compareHistory({ versions: ['1', '2'], fingerprint: 'f1' }, [migration('1')], recorded);
    expect(result.problems.join()).toMatch(/1 migration\(s\) this checkout does not \(another branch\?\): 2/);
  });

  it('refuses a migration older than the newest applied one', () => {
    const result = compareHistory({ versions: ['1', '3'], fingerprint: 'f1' }, [migration('1'), migration('2'), migration('3')], { fingerprint: 'f1', applied: { '1': 'hash-1', '3': 'hash-3' } });
    expect(result.problems.join()).toMatch(/older than the newest applied one/);
  });

  it('refuses a history changed outside the tool, or never recorded by it', () => {
    expect(compareHistory({ versions: ['1', '2'], fingerprint: 'other' }, [migration('1'), migration('2')], recorded).problems.join()).toMatch(/changed outside/);
    expect(compareHistory({ versions: ['1', '2'], fingerprint: 'f1' }, [migration('1'), migration('2')], null).problems.join()).toMatch(/never recorded/);
  });
});

describe('a managed test environment is used only by the run that holds it', () => {
  let home = '';
  afterEach(() => { if (home) rmSync(home, { recursive: true, force: true }); });

  function environment(lock: Record<string, string> | null) {
    home = mkdtempSync(path.join(os.tmpdir(), 'gold-test-env-'));
    mkdirSync(path.join(home, 'gold_test_db'));
    writeFileSync(path.join(home, 'gold_test_db', 'state.json'), JSON.stringify({ ports: { api: 54421 } }));
    if (lock) writeFileSync(path.join(home, 'gold_test_db', 'lock.json'), JSON.stringify(lock));
    return home;
  }
  const run = {
    GOLD_TEST_STACK: 'disposable',
    SUPABASE_URL: 'http://127.0.0.1:54421',
    SUPABASE_DB_URL: 'postgresql://postgres:postgres@127.0.0.1:54422/postgres',
    SUPABASE_ANON_KEY: 'anon',
    SUPABASE_SERVICE_ROLE_KEY: 'service',
  };
  const options = (directory: string) => ({ working: { api: '54321', database: '54322', mail: '54324' }, ci: false, home: directory });

  it('accepts the holder, by the token pnpm env:run gave it', () => {
    const directory = environment({ token: 'held', owner: 'pid 1', purpose: 'pnpm test:db', since: 'now' });
    expect(managedEnvironmentProblems({ ...run, GOLD_TEST_ENV_LOCK: 'held' }, directory)).toEqual([]);
    expect(() => loadTestStack('database tests', { ...run, GOLD_TEST_ENV_LOCK: 'held' }, {}, options(directory))).not.toThrow();
  });

  it('refuses a run that does not hold it, naming who does', () => {
    const directory = environment({ token: 'held', owner: 'pid 1', purpose: 'pnpm test:db', since: 'now' });
    expect(() => loadTestStack('database tests', { ...run, GOLD_TEST_ENV_LOCK: 'other' }, {}, options(directory))).toThrow(/gold_test_db is held by pid 1 \(pnpm test:db/);
    expect(() => loadTestStack('database tests', { ...run }, {}, options(directory))).toThrow(/gold_test_db is held by pid 1/);
  });

  it('refuses a run against a free environment that did not go through pnpm env:run', () => {
    const directory = environment(null);
    expect(() => loadTestStack('database tests', { ...run }, {}, options(directory))).toThrow(/gold_test_db is a shared test environment and this run does not hold it/);
  });

  it('leaves any other declared disposable stack to the existing rules', () => {
    const directory = environment(null);
    expect(managedEnvironmentProblems({ ...run, SUPABASE_URL: 'http://127.0.0.1:55321' }, directory)).toEqual([]);
  });
});
