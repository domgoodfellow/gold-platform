import { loadTestStack } from './test-stack';
// Extends `expect` with DOM matchers (`toBeInTheDocument`, `toHaveAttribute`, `toHaveFocus`, …)
// for every test, not only jsdom ones — the import only adds matchers, it touches no DOM itself,
// so a node-environment test that never uses them is unaffected.
import '@testing-library/jest-dom/vitest';

// jsdom has no native dialog lifecycle. Real-browser tests prove modal focus and inertness.
if (typeof HTMLDialogElement !== 'undefined') {
  if (!HTMLDialogElement.prototype.showModal) HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
    this.querySelector<HTMLElement>('button, input, textarea')?.focus();
  };
  if (!HTMLDialogElement.prototype.close) HTMLDialogElement.prototype.close = function () { this.open = false; };
}

// Local test credentials come from the root .env.test, which `pnpm db:start` writes and
// .gitignore excludes, unless the run names a whole stack of its own (`test-stack.ts`); a partly
// named stack is refused here, before any test opens a connection. Nothing here reads production
// configuration.
loadTestStack('tests');
