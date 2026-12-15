import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Database tests never reach the owner's working stack by default (docs/testing.md, "Which local
 * database a check may use"). The rule lives in `tests/support/test-stack.ts`; this keeps every way
 * into a database test going through it, and keeps helpers from carrying an address of their own.
 */
const WEB = fileURLToPath(new URL('../../../', import.meta.url));
const ROOT = join(WEB, '..', '..');
const read = (path: string) => readFileSync(join(WEB, path), 'utf8');
const WORKING_ADDRESS = /127\.0\.0\.1:5432[0-9]|localhost:5432[0-9]/;

describe('every database test resolves a declared disposable target first', () => {
  it('runs the shared setup before every Vitest file, and the setup asks the manifest and the resolver', () => {
    expect(read('vitest.config.mts')).toMatch(/setupFiles:\s*\[\s*'\.\/tests\/support\/setup\.ts'\s*\]/);
    const setup = read('tests/support/setup.ts');
    expect(setup).toContain('const testPath = expect.getState().testPath;');
    expect(setup).toMatch(/if \(needsDatabase\(testPath\)\) \{\s*loadTestStack\(/);
  });

  it('runs the browser guard when the base Playwright config loads', () => {
    expect(read('playwright.config.ts')).toMatch(/assertLocalE2eEnvironment\(\)/);
    expect(read('tests/browser/environment-guard.ts')).toContain("loadTestStack('browser tests')");
  });

  it('leaves shared helpers and schema checks no default address to fall back to', () => {
    const files = [
      ...readdirSync(join(WEB, 'tests/support')).map((name) => `tests/support/${name}`),
      ...readdirSync(join(WEB, 'tests/architecture/database')).map((name) => `tests/architecture/database/${name}`),
    ].filter((path) => path.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(10);
    expect(files.filter((path) => WORKING_ADDRESS.test(read(path)))).toEqual([]);
  });

  it('declares disposable only the stacks CI has just started', () => {
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    const written = ci.match(/\} > \.env\.test/g) ?? [];
    expect(written.length).toBeGreaterThan(0);
    expect(ci.match(/echo "GOLD_TEST_STACK=disposable"/g) ?? []).toHaveLength(written.length);
  });
});
