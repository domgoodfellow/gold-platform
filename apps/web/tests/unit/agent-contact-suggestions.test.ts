import { describe, expect, it, vi } from 'vitest';
import { describeAction, executorFor, prepareAction, readContactClassification, reasonActionCannotRun } from '@/lib/domain/assistant/actions';
import { ACTION_CATALOGUE, TOOL_CATALOGUE } from '@/lib/domain/ai/agents';
import { classifyContacts, countContacts } from '@/lib/domain/contacts/contacts';

vi.mock('@/lib/domain/contacts/contacts', async (original) => ({ ...(await original<typeof import('@/lib/domain/contacts/contacts')>()), classifyContacts: vi.fn(async () => ({ matching: 31, changed: 31 })), countContacts: vi.fn(async () => 31) }));

const NAME = 'propose_contact_classification';
const A = '11111111-1111-4111-8111-111111111111';
const db = {} as never;

describe('a suggestion to mark contacts', () => {
  it('needs something to mark them and a plain way of saying who', () => {
    expect(reasonActionCannotRun(NAME, { industry: 'roof' })).toContain('does not say what to mark');
    expect(reasonActionCannotRun(NAME, { mark_as: 'lead' })).toContain('does not say which contacts');
    expect(reasonActionCannotRun(NAME, { mark_as: 'lead', everyone: true })).toBeNull();
    expect(reasonActionCannotRun(NAME, { mark_as: 'lead', contact_ids: [A] })).toBeNull();
    expect(reasonActionCannotRun(NAME, { mark_as: 'lead', contact_ids: `['${A}']` })).toBeNull();
    expect(reasonActionCannotRun(NAME, { mark_as: 'lead', contact_ids: ['Bob’s Roofing'] })).toContain('does not name real contacts');
  });

  it('refuses a filter it cannot read rather than covering more contacts', () => {
    for (const bad of [{ lifecycle: 'new' }, { website: 'none' }, { temperature: 'icy' }, { contact_type: 'business' }, { industry: 7 }, { mark_as: 'friend' }]) {
      expect(reasonActionCannotRun(NAME, { mark_as: 'lead', province: 'ON', ...bad })).not.toBeNull();
    }
    // Only characters a search discards: nothing is left to narrow by.
    expect(reasonActionCannotRun(NAME, { mark_as: 'lead', search: '%%' })).toContain('does not say which contacts');
  });

  it('counts who it covers itself, whatever number the model gave, and says so on the card', async () => {
    const prepared = await prepareAction(db, 'org', { name: NAME, arguments: { mark_as: 'lead', set_temperature: 'warm', industry: 'roof', province: 'ON', matching: 3 } });
    expect(prepared).toMatchObject({ refusal: null, arguments: { matching: 31 } });
    expect(describeAction(NAME, prepared.arguments)).toBe('31 contacts → Lead, Warm temperature. Industry “roof”, province “ON”.');
    expect(describeAction(NAME, { mark_as: 'customer', everyone: true, matching: 1 })).toBe('1 contact → Customer. Every active contact.');
    vi.mocked(countContacts).mockResolvedValueOnce(0);
    expect((await prepareAction(db, 'org', { name: NAME, arguments: { mark_as: 'lead', industry: 'x' } })).refusal).toBe('No contact matches that.');
  });

  it('marks exactly who was approved, and nobody when the number has changed', async () => {
    const values = { mark_as: 'lead', industry: 'roof', matching: 31 };
    await executorFor(NAME)!(db, { organizationId: 'org', arguments: values });
    expect(classifyContacts).toHaveBeenCalledWith(db, { organizationId: 'org', target: readContactClassification(values).target, lifecycle: 'lead', leadTemperature: undefined });
    vi.mocked(classifyContacts).mockClear();
    vi.mocked(countContacts).mockResolvedValueOnce(32);
    await expect(executorFor(NAME)!(db, { organizationId: 'org', arguments: values })).rejects.toThrow('32 contacts match now, not 31. Ask again.');
    expect(classifyContacts).not.toHaveBeenCalled();
  });

  it('can be chosen when editing an agent', () => {
    expect(TOOL_CATALOGUE.map((tool) => tool.key)).toContain('find_contacts');
    expect(ACTION_CATALOGUE.map((action) => action.key)).toContain(NAME);
  });
});
