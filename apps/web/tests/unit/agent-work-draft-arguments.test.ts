import { describe, expect, it } from 'vitest';
import { draftStepList, draftTypeIds, reasonActionCannotRun } from '@/lib/domain/assistant/actions';

const A = '3e97a4fe-e0d9-4020-882d-e1e598edfbf7';
const B = '3077770d-e110-4393-ba2f-774c7f1be6fa';
const draft = { title: 'Check Client intake', description: 'Compare it with Intake call.', completion_criterion: 'The owner has decided', because: 'Similar names' };

describe('a Work item draft as a model writes it', () => {
  it('reads the Work types from a list, or from a list written as text', () => {
    expect(draftTypeIds([A, B])).toEqual([A, B]);
    // Seen from llama3.1:8b on the local stack: the list arrived as Python-style text.
    expect(draftTypeIds(`['${A}']`)).toEqual([A]);
    expect(draftTypeIds(`["${A}", "${B}"]`)).toEqual([A, B]);
    expect(draftTypeIds([A, A.toUpperCase()])).toEqual([A]);
  });

  it('names no Work type when none is an ID', () => {
    expect(draftTypeIds('Client intake')).toEqual([]);
    expect(draftTypeIds(['Client intake', 42])).toEqual([]);
    expect(draftTypeIds(undefined)).toEqual([]);
    expect(reasonActionCannotRun('propose_work_item', { ...draft, type_ids: 'Client intake' })).toContain('does not name the Work types');
  });

  it('accepts the draft once its types are readable, however they were written', () => {
    expect(reasonActionCannotRun('propose_work_item', { ...draft, type_ids: `['${A}']` })).toBeNull();
    expect(reasonActionCannotRun('propose_work_item', { ...draft, type_ids: [A], steps: ['Compare their stages'] })).toBeNull();
  });

  it('reads steps from a list, JSON text, or one per line, and refuses anything else', () => {
    expect(draftStepList(['Compare their stages'])).toEqual(['Compare their stages']);
    expect(draftStepList("['Compare their stages', 'Ask the owner']")).toEqual(['Compare their stages', 'Ask the owner']);
    expect(draftStepList('1. Compare their stages\n- Ask the owner\n')).toEqual(['Compare their stages', 'Ask the owner']);
    expect(draftStepList(undefined)).toEqual([]);
    expect(draftStepList([1, 2])).toBeNull();
    expect(reasonActionCannotRun('propose_work_item', { ...draft, type_ids: [A], steps: { first: 'x' } })).toContain('not readable');
  });
});
