import { readFileSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

type Manifest = {
  categories: Record<string, { runner: string; dir: string; gate: boolean; requires?: string }>;
  files: Record<string, { category: string }>;
};
const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../../test-manifest.json', import.meta.url)), 'utf8')) as Manifest;

// `pnpm test:<category>` (scripts/test.mjs) names categories from `test-manifest.json` in
// GOLD_TEST_CATEGORIES, and this turns them into an exact include list. With it unset — which is
// what `pnpm test` and `pnpm check` do — the glob finds every file, so a test nobody classified
// still runs there and `tests/architecture/static/test-manifest.test.ts` is what fails for it.
function includeFor(categories: string | undefined): string[] {
  if (!categories) return ['tests/**/*.test.{ts,tsx}'];
  const wanted = categories.split(',');
  return Object.entries(manifest.files)
    .filter(([path, entry]) => path.startsWith('apps/web/tests/') && wanted.includes(entry.category))
    .map(([path]) => path.replace(/^apps\/web\//, ''));
}

// A Vitest category outside the gate (a vendor sandbox, called with credentials) must never ride
// along in the default run, or `pnpm check` would call a live vendor. Excluded by directory, and
// only when no category was asked for by name.
function excludeFor(categories: string | undefined): string[] {
  if (categories) return configDefaults.exclude;
  const outsideTheGate = Object.values(manifest.categories)
    .filter((category) => category.runner === 'vitest' && !category.gate)
    .map((category) => `${category.dir.replace(/^apps\/web\//, '')}/**`);
  return [...configDefaults.exclude, ...outsideTheGate];
}

// Files the manifest classifies as needing nothing (no database, no app, no credentials) share no
// state, so they run several at a time. Everything else — database files, and any file the manifest
// does not list — runs one file at a time, after them.
const independentCategories = new Set(Object.entries(manifest.categories).filter(([, category]) => category.runner === 'vitest' && category.requires === 'none').map(([name]) => name));
const webFile = (path: string) => path.replace(/^apps\/web\//, '');
const independentFiles = Object.entries(manifest.files)
  .filter(([path, entry]) => path.startsWith('apps/web/tests/') && independentCategories.has(entry.category))
  .map(([path]) => webFile(path));

/**
 * How many independent files run at once: GOLD_TEST_WORKERS when set, otherwise a conservative share
 * of this machine — a quarter of its processors, and what free memory allows after keeping 1 GiB back
 * at 0.75 GiB a worker (a component worker measured about 0.3 GiB), never more than six.
 */
function independentWorkers(): number {
  const asked = Number(process.env.GOLD_TEST_WORKERS);
  if (Number.isInteger(asked) && asked > 0) return asked;
  const gib = 2 ** 30;
  return Math.max(1, Math.min(6, Math.floor(os.availableParallelism() / 4), Math.floor((os.freemem() - gib) / (0.75 * gib))));
}

function projectsFor(categories: string | undefined) {
  const include = includeFor(categories);
  const independent = categories ? include.filter((file) => independentFiles.includes(file)) : independentFiles;
  const shared = categories ? include.filter((file) => !independentFiles.includes(file)) : include;
  return [
    ...(independent.length ? [{
      extends: true as const,
      test: { name: 'independent', include: independent, fileParallelism: true, maxWorkers: independentWorkers(), sequence: { groupOrder: 0 } },
    }] : []),
    ...(shared.length ? [{
      extends: true as const,
      // Database suites share one local Postgres and some of its global tables (the operating
      // organization, platform plans). One file at a time is what makes them safe in any order.
      test: { name: 'database', globalSetup: ['./tests/support/billing-environment.ts'], include: shared, exclude: [...excludeFor(categories), ...(categories ? [] : independentFiles)], fileParallelism: false, maxWorkers: 1, sequence: { groupOrder: 1 } },
    }] : []),
  ];
}

export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('.', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    exclude: excludeFor(process.env.GOLD_TEST_CATEGORIES),
    // These tests talk to a real Postgres with real RLS. That is the point: an in-memory
    // fake cannot prove a policy, and a policy is what the milestone claims.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    setupFiles: ['./tests/support/setup.ts'],
    projects: projectsFor(process.env.GOLD_TEST_CATEGORIES),
  },
});
