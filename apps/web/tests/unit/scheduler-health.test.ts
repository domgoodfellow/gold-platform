import type { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { schedulerState } from '@/lib/domain/platform/scheduler';
import { missingPages } from '../../scripts/clear-stale-route-types.mjs';

describe('whether a scheduled task is running', () => {
  const now = new Date('2026-12-28T12:00:00Z');
  const at = (minutes: number, lastOutcome: string | null = 'succeeded') => ({ lastStartedAt: new Date(now.getTime() - minutes * 60_000).toISOString(), lastOutcome });

  it('tells a stopped clock from a quiet day by when it last started', () => {
    expect(schedulerState(at(14), 'automation-tick', now)).toBe('running');
    expect(schedulerState(at(36), 'automation-tick', now)).toBe('late');
    expect(schedulerState(at(11), 'customer-notifications', now)).toBe('late');
  });

  it('says failing while it still runs, and claims nothing when no run was ever recorded', () => {
    expect(schedulerState(at(5, 'failed'), 'integration-sync', now)).toBe('failing');
    expect(schedulerState({ lastStartedAt: null, lastOutcome: null }, 'integration-sync', now)).toBe('never');
  });
});

describe('a generated route file', () => {
  it('is stale only when it names a page that is gone', () => {
    const file = path.join('app-root', '.next', 'types', 'validator.ts');
    const source = 'typeof import("../../app/kept/page.js")\ntypeof import("../../app/gone/page.js")\ntypeof import("../../app/gone/page.js")';
    const read = (() => source) as unknown as typeof readFileSync;
    const exists = (candidate: unknown) => String(candidate).endsWith(path.join('kept', 'page.tsx'));
    expect(missingPages(file, read, exists)).toEqual(['../../app/gone/page']);
    expect(missingPages(file, read, () => true)).toEqual([]);
  });
});
