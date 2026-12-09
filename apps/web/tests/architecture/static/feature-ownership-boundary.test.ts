import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The ownership boundary between routes and features (docs/architecture.md → Application layering).
 * `app/**` is the URL boundary: it holds only the files Next.js gives a meaning to by name, and it
 * composes features. A feature owns its whole interaction — screens, forms and the Server Actions
 * they submit to — so nothing in `features/**` ever imports from `app/**`, and moving or renaming
 * an address cannot break a screen.
 */

const WEB = fileURLToPath(new URL('../../..', import.meta.url)).replace(/\\/g, '/').replace(/\/?$/, '/');
const APP = `${WEB}app`;
const FEATURES = `${WEB}features`;
const COMPONENTS = `${WEB}components`;
const UI = `${WEB}components/ui`;

/** File names Next.js gives a meaning to inside `app/`, plus the global stylesheet. */
const ROUTE_FILES = new Set([
  'page.tsx', 'layout.tsx', 'template.tsx', 'loading.tsx', 'error.tsx', 'not-found.tsx', 'global-error.tsx',
  'default.tsx', 'route.ts', 'robots.ts', 'sitemap.ts', 'manifest.ts', 'opengraph-image.tsx', 'twitter-image.tsx',
  'icon.tsx', 'apple-icon.tsx', 'globals.css',
]);

function filesUnder(dir: string, match: RegExp = /\.tsx?$/): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...filesUnder(path, match));
    else if (match.test(entry.name)) files.push(path);
  }
  return files;
}

/** Every module specifier a file imports from, including type-only, re-export and dynamic forms. */
function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
  for (const match of source.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) specifiers.push(match[1]);
  return specifiers;
}

describe('app/ is the URL boundary only', () => {
  it('holds nothing but the files Next.js gives a meaning to by name', () => {
    const offenders = filesUnder(APP, /./)
      .filter((file) => !ROUTE_FILES.has(file.slice(file.lastIndexOf('/') + 1)))
      .map((file) => file.slice(WEB.length));
    expect(offenders, 'move these into the feature that owns them').toEqual([]);
  });
});

describe('a feature owns its whole interaction', () => {
  it('nothing under features/** imports from app/**, by alias or by relative path', () => {
    const offenders: string[] = [];
    for (const file of filesUnder(FEATURES)) {
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        const relativeIntoApp = /^\.\.?\//.test(specifier) && /(^|\/)app\//.test(specifier);
        if (specifier.startsWith('@/app/') || relativeIntoApp) offenders.push(`${file.slice(FEATURES.length)} imports ${specifier}`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('queries no table or database function itself: reads and writes go through lib/domain or lib/application', () => {
    const offenders: string[] = [];
    for (const file of filesUnder(FEATURES)) {
      const source = readFileSync(file, 'utf8');
      for (const match of source.matchAll(/\.(from|rpc)\(\s*['"`]([a-z_]+)['"`]/g)) {
        offenders.push(`${file.slice(FEATURES.length)} calls .${match[1]}('${match[2]}')`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});

/**
 * `apps/web/components` is shared GildOps application UI, one layer below `features/` and `app/`.
 * It never consumes either (`docs/ui-system.md`, `components/README.md`).
 */
describe('a shared component imports no feature, route or database/adapter layer', () => {
  const FORBIDDEN = [/^@\/features\//, /^@\/app\//, /^@\/lib\/db\//, /^@\/lib\/adapters\//];

  it('nothing under components/** imports a feature, a route, the database handle or an adapter', () => {
    const offenders: string[] = [];
    for (const file of filesUnder(COMPONENTS)) {
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        if (FORBIDDEN.some((pattern) => pattern.test(specifier))) {
          offenders.push(`${file.slice(COMPONENTS.length)} imports ${specifier}`);
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});

/**
 * `components/ui` is the generic, source-owned primitive layer (`components/ui/README.md`). It
 * knows React, Radix and the closed Appearance preset registry, and nothing of GildOps: it imports
 * only its own siblings, `@/lib/design-system` and outside libraries.
 */
describe('components/ui imports nothing from the application', () => {
  it('reaches only its siblings, the design-system registry and outside libraries', () => {
    const offenders: string[] = [];
    for (const file of filesUnder(UI)) {
      for (const specifier of importSpecifiers(readFileSync(file, 'utf8'))) {
        const sibling = /^\.\/[\w-]+$/.test(specifier);
        const external = !specifier.startsWith('.') && !specifier.startsWith('@/');
        if (!sibling && !external && specifier !== '@/lib/design-system') {
          offenders.push(`${file.slice(UI.length)} imports ${specifier}`);
        }
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});
