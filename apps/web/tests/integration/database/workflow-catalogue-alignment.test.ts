import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FEATURE_WORKFLOWS } from '@/lib/domain/automation/registry';
import { stackValue } from '@/tests/support/test-stack';

/**
 * Three descriptions of what an automation can do — the catalogue a Plan is built from, the kinds a rule
 * may hold, and the built-in workflows — say the same thing (ADR-080).
 */
let pg: Client;
let states: Map<string, string>;
beforeAll(async () => {
  pg = new Client({ connectionString: stackValue('SUPABASE_DB_URL') });
  await pg.connect();
  states = new Map((await pg.query('select key, implementation_state from public.platform_catalog_features')).rows.map((row) => [row.key, row.implementation_state]));
});
afterAll(async () => { await pg?.end(); });

/** The values a check constraint allows, read from the constraint itself. */
async function allowed(table: string, column: string): Promise<string[]> {
  const { rows } = await pg.query(
    `select pg_get_constraintdef(c.oid) def from pg_constraint c where c.conrelid = $1::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) ~ ('^CHECK \\(\\(\\(?' || $2 || ' = ANY')`, [table, column]);
  expect(rows, `${table}.${column}`).toHaveLength(1);
  return [...(rows[0].def as string).matchAll(/'([a-z_]+)'/g)].map((match) => match[1]);
}
const TRIGGER_FEATURE: Record<string, string> = {
  event: 'domain_event_trigger', schedule: 'schedule_trigger', external_reading: 'external_condition_trigger', counter_threshold: 'counter_trigger',
};

describe('the catalogue and what runs', () => {
  it('has an available Feature for every trigger a rule can have', async () => {
    const kinds = await allowed('public.automation_rules', 'trigger_kind');
    expect(kinds.sort()).toEqual(Object.keys(TRIGGER_FEATURE).sort());
    for (const kind of kinds) expect(states.get(TRIGGER_FEATURE[kind]), kind).toBe('available');
  });

  it('has an available Feature for every step a rule can take, by the name the runtime asks for', async () => {
    for (const kind of await allowed('public.automation_actions', 'action_kind')) {
      for (const channel of kind === 'notify' ? ['email', 'sms'] : [null]) {
        const { rows } = await pg.query('select app.automation_action_feature($1, $2) feature', [kind, channel]);
        // Null: the step is part of writing rules at all, and `rule_authoring` answers for it.
        if (rows[0].feature === null) continue;
        // Text messages wait on a carrier connection GildOps does not have, and the catalogue says so.
        expect(states.get(rows[0].feature), `${kind} ${channel ?? ''}`).toBe(rows[0].feature === 'sms_action' ? 'planned' : 'available');
      }
    }
    expect(states.get('rule_authoring')).toBe('available');
  });

  it('claims nothing that is not built', () => {
    for (const key of ['update_customer_action', 'voice_action', 'branching', 'voicemail', 'transcription']) expect([undefined, 'planned'], key).toContain(states.get(key));
  });

  it('has an available Feature behind every built-in workflow', () => {
    const wrong = FEATURE_WORKFLOWS.flatMap((entry) => entry.requires.features.filter((key) => states.get(key) !== 'available').map((key) => `${entry.key}: ${key} is ${states.get(key) ?? 'missing'}`));
    expect(wrong).toEqual([]);
  });
});
