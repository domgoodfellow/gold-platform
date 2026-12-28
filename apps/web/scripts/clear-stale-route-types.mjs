// `next dev` and `next build` leave a `validator.ts` naming every page they saw. A page removed since
// then stays named there until that same command runs again, and `tsc` fails on a file nobody wrote.
// `next typegen` does not touch it. This removes a validator only when it names a page that is gone; the
// command that owns it writes it again. Run by `pnpm typecheck`.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('..', import.meta.url));
export const VALIDATORS = ['.next/types/validator.ts', '.next/dev/types/validator.ts', 'build/next-test-browser/types/validator.ts', 'build/next-test-browser/dev/types/validator.ts'];

/** The pages a validator names that no longer exist. */
export function missingPages(file, read = readFileSync, exists = existsSync) {
  const directory = path.dirname(file);
  return [...new Set([...read(file, 'utf8').matchAll(/import\("(\.[^"]+)\.js"\)/g)].map((match) => match[1]))]
    .filter((page) => !['.tsx', '.ts', '.jsx', '.js'].some((extension) => exists(path.resolve(directory, page + extension))));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const relative of VALIDATORS) {
    const file = path.join(WEB, relative);
    if (!existsSync(file)) continue;
    const missing = missingPages(file);
    if (!missing.length) continue;
    rmSync(file);
    console.log(`Removed ${relative}: it named ${missing.length} page(s) that no longer exist.`);
  }
}
