import { expect } from 'vitest';
import { isClassified, loadTestStack, needsDatabase } from './test-stack';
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

// This file runs before each test file is imported. A file the manifest classifies as needing a
// database (or does not classify at all) must resolve a declared disposable target here
// (`test-stack.ts`), or it fails before it can open a connection. Every other file gets no stack:
// nothing is read from `.env.test` for it. Nothing here reads production configuration.
const testPath = expect.getState().testPath;
if (needsDatabase(testPath)) {
  loadTestStack(isClassified(testPath) ? 'database tests' : 'a test file test-manifest.json does not list (treated as needing a database until it is classified)');
}
