import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import tailwindcss from '@tailwindcss/postcss';
import { describe, expect, it } from 'vitest';

/**
 * The regression: `apps/web/app/globals.css` compiled successfully — `pnpm check` is
 * TypeScript, lint, tests and a Next build, and none of those fail when a class is simply never
 * generated — while the browser rendered a sidebar with no reserved width, because a class that
 * appeared only inside the shared primitives was never scanned and never emitted. The primitives
 * then lived in a separate workspace package; they now live in `components/ui`, and the
 * stylesheet still names that folder explicitly rather than relying on automatic detection.
 *
 * Two levels, deliberately: the first is the structural contract (`@source` names the real
 * directory, and the components the shell actually renders live under it). The second runs the
 * *real* `@tailwindcss/postcss` plugin — the one `postcss.config.mjs` wires into the actual build —
 * against the actual file, and proves a class defined only in a primitive is genuinely emitted,
 * not merely that a directive mentioning it exists. TypeScript/build success was already green
 * when this broke; this is the check that would not have been.
 */

const WEB_ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const GLOBALS_CSS_PATH = fileURLToPath(new URL('../../../app/globals.css', import.meta.url));
const css = readFileSync(GLOBALS_CSS_PATH, 'utf8');

describe('the Tailwind source contract for the shared primitives', () => {
  it('registers an @source directive for components/ui', () => {
    expect(css).toMatch(/@source\s+"([^"]*components\/ui[^"]*)"/);
  });

  it('the registered path actually resolves to apps/web/components/ui', () => {
    const match = css.match(/@source\s+"([^"]+)"/);
    expect(match).not.toBeNull();

    const sourcePath = fileURLToPath(new URL(match![1], new URL('../../../app/', import.meta.url)));
    expect(existsSync(sourcePath)).toBe(true);
    expect(sourcePath.replace(/\\/g, '/')).toMatch(/apps\/web\/components\/ui\/?$/);
  });

  it('every component the shell relies on actually lives under that path', () => {
    const match = css.match(/@source\s+"([^"]+)"/)!;
    const sourcePath = fileURLToPath(new URL(match[1], new URL('../../../app/', import.meta.url)));

    for (const component of [
      'sidebar.tsx',
      'sheet.tsx',
      'dropdown-menu.tsx',
      'alert.tsx',
      'sonner.tsx',
    ]) {
      expect(existsSync(`${sourcePath}/${component}`)).toBe(true);
    }
  });
});

describe('the compiled output, through the real @tailwindcss/postcss plugin', () => {
  it('emits a utility defined only inside components/ui/sidebar.tsx', async () => {
    const result = await postcss([tailwindcss({ base: WEB_ROOT })]).process(css, {
      from: GLOBALS_CSS_PATH,
    });

    // `w-(--sidebar-width)` appears nowhere else in apps/web — only in the shared `Sidebar`'s own
    // gap/container elements. Its presence in the compiled CSS is not a stand-in for the fixed
    // sidebar width the regression's symptom was missing; it is that reservation.
    expect(result.css).toContain('var(--sidebar-width)');
  });

  it('emits a utility defined only inside components/ui/dropdown-menu.tsx', async () => {
    const result = await postcss([tailwindcss({ base: WEB_ROOT })]).process(css, {
      from: GLOBALS_CSS_PATH,
    });

    expect(result.css).toContain('var(--radix-dropdown-menu-trigger-width)');
  });
});
