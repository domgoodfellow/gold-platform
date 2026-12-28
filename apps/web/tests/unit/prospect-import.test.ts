import { gunzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { compressLargeFile } from '@/features/integrations/imports/upload-source-form';
import { parseCsv } from '@/lib/domain/files/parsers/csv';
import { importValue, normalizeImportRow, suggestMapping } from '@/lib/domain/integrations/mappings';
import type { FieldDefinition } from '@/lib/domain/fields/field-definitions';
import { sourceRowsForImport } from '@/lib/domain/integrations/import-runs';

vi.mock('@/features/integrations/imports/actions', () => ({ uploadSourceAction: vi.fn() }));

describe('prospect source intake', () => {
  it('compresses a file the host would refuse, and sends a small one as it is', async () => {
    const form = (text: string) => { const data = new FormData(); data.set('file', new File([text], 'leads.csv', { type: 'text/csv' })); return compressLargeFile(data); };
    const text = `name\n${'Business Ltd\n'.repeat(300_000)}`;
    const large = await form(text);
    expect(large.get('compressed')).toBe('gzip');
    const sent = large.get('file') as File;
    expect(sent.name).toBe('leads.csv');
    expect(sent.size).toBeLessThan(text.length / 10);
    expect(gunzipSync(Buffer.from(await sent.arrayBuffer())).toString()).toBe(text);
    expect((await form('name\nBusiness\n')).get('compressed')).toBeNull();
  });
  it('retains more than 5,000 rows without truncation', () => {
    const parsed = parseCsv(['name,email', ...Array.from({ length: 5001 }, (_, i) => `Business ${i},`)].join('\n'));
    expect(parsed.rows).toHaveLength(5001);
    expect(parsed.totalRows).toBe(5001);
    expect(parsed.truncated).toBe(false);
  });
  it('refuses malformed rows rather than shifting source columns', () => {
    expect(() => parseCsv('name,email\nBusiness,a@example.test,extra')).toThrow();
  });
  it('accepts a single-column CSV', () => {
    expect(parseCsv('name\nBusiness\n').rows).toEqual([{ name: 'Business' }]);
  });
  it('normalizes missing email and literal nulls without inventing business names', () => {
    const mapping = suggestMapping(['name', 'email', 'phone', 'province'], []);
    expect(normalizeImportRow(mapping, [], { name: 'Business', email: 'null', phone: '14165551234', province: 'ON' })).toMatchObject({
      normalized: { name: 'Business', email: null, phone: '+14165551234', location: { province: 'ON', city: null, address: null } }, validationErrors: [],
    });
    expect(normalizeImportRow(mapping, [], { name: 'NULL', email: '', phone: '', province: 'null' }).validationErrors).not.toHaveLength(0);
    expect(importValue(undefined)).toBe('');
  });
  it('keeps source identity stable across reordered rows and scopes it to the source filename', () => {
    const rows = [{ source_record_id: '42', name: 'Business' }, { source_record_id: '43', name: 'Other' }];
    const first = sourceRowsForImport(rows, 'leads.csv');
    expect(sourceRowsForImport([...rows].reverse(), 'leads.csv')[1].key).toBe(first[0].key);
    expect(sourceRowsForImport(rows, 'unrelated.csv')[0].key).not.toBe(first[0].key);
    expect(sourceRowsForImport([{ name: 'Business', phone: '' }], 'leads.csv')[0].key)
      .toBe(sourceRowsForImport([{ phone: '', name: 'Business' }], 'leads.csv')[0].key);
  });
});

describe('contact classification intake', () => {
  it('maps lifecycle and temperature independently and reports invalid values', () => {
    const mapping = suggestMapping(['name','lifecycle','temperature'], []);
    expect(normalizeImportRow(mapping, [], {name:'Lead',lifecycle:'Prospect',temperature:'HOT'})).toMatchObject({normalized:{lifecycle:'prospect',lead_temperature:'hot'},validationErrors:[]});
    expect(normalizeImportRow(mapping, [], {name:'Invalid',lifecycle:'won',temperature:'urgent'}).validationErrors).toHaveLength(2);
    expect(normalizeImportRow(suggestMapping(['name'],[]), [], {name:'No classification'}).normalized).not.toHaveProperty('lifecycle');
  });
  it('reads a written yes or no as the answer it gives, and leaves an unanswered one alone', () => {
    const field = (key: string, kind: string) => ({ id: key, key, label: key, kind, entity: 'customer', options: [], required: false, position: 0 }) as unknown as FieldDefinition;
    const definitions = [field('do_not_call', 'boolean'), field('province', 'text')];
    const mapping = suggestMapping(['name', 'do_not_call'], definitions);
    expect(mapping.some(entry => entry.target.kind === 'custom')).toBe(true);
    const custom = (value: string) => normalizeImportRow(mapping, definitions, { name: 'Business', do_not_call: value });
    for (const no of ['false', 'FALSE', 'no', 'N', '0']) expect(custom(no)).toMatchObject({ normalized: { custom: { do_not_call: false } }, validationErrors: [] });
    for (const yes of ['true', 'TRUE', 'yes', 'Y', '1']) expect(custom(yes)).toMatchObject({ normalized: { custom: { do_not_call: true } }, validationErrors: [] });
    expect(custom('').normalized.custom).not.toHaveProperty('do_not_call');
    expect(custom('maybe').validationErrors).toEqual([expect.stringContaining('isn’t a yes or no')]);
    // Another file without the column says nothing about it, so it cannot clear a contact's own answer.
    expect(normalizeImportRow(suggestMapping(['name'], definitions), definitions, { name: 'Business' }).normalized.custom).not.toHaveProperty('do_not_call');
  });
  it('starts a new contact from what its source lead status says, unless the row or the file says otherwise', () => {
    const definitions = [{ id: 'lead_status', key: 'lead_status', label: 'Source lead status', kind: 'text', entity: 'customer', options: [], required: false, position: 0 } as unknown as FieldDefinition];
    const mapping = suggestMapping(['name', 'lead_status', 'lifecycle'], definitions);
    const read = (status: string, over: Record<string, string> = {}, fileWide?: string) => normalizeImportRow(
      [...mapping, ...(fileWide ? [{ sourceColumn: '__default_lifecycle', fixedValue: fileWide, target: { kind: 'core' as const, field: 'default_lifecycle' as const }, transform: 'none' as const }] : [])],
      definitions, { name: 'Business', lead_status: status, ...over }).normalized;
    expect(read('ACTIVE').default_lifecycle).toBe('lead');
    expect(read('Follow up').default_lifecycle).toBe('lead');
    expect(read('INTERESTED')).toMatchObject({ default_lifecycle: 'lead', default_lead_temperature: 'warm' });
    expect(read('UNINTERESTED')).toMatchObject({ default_lifecycle: 'lead', default_lead_temperature: 'cold' });
    // Bad data stays unclassified, which is what Needs review lists, even when the file is said to be leads.
    expect(read('BAD_DATA', {}, 'lead')).not.toHaveProperty('default_lifecycle');
    expect(read('ACTIVE', {}, 'customer').default_lifecycle).toBe('customer');
    expect(read('ACTIVE', { lifecycle: 'prospect' }).lifecycle).toBe('prospect');
    expect(read('something else')).not.toHaveProperty('default_lifecycle');
  });
  it('keeps a province on the contact when the row has no address or city to make a place from', () => {
    const definitions = [{ id: 'province', key: 'province', label: 'Province', kind: 'text', entity: 'customer', options: [], required: false, position: 0 } as unknown as FieldDefinition];
    expect(normalizeImportRow(suggestMapping(['name', 'province'], definitions), definitions, { name: 'Business', province: 'ON' }).normalized.custom).toMatchObject({ province: 'ON' });
  });
  it('uses provider identity even when mapped contact values change', () => {
    const old = sourceRowsForImport([{__source_record_id:'row-42', name:'Before'}], 'resource-1');
    const next = sourceRowsForImport([{__source_record_id:'row-42', name:'After'}], 'resource-1');
    expect(next[0].key).toBe(old[0].key);
    expect(sourceRowsForImport([{__source_record_id:'row-42',name:'After'}], 'resource-2')[0].key).not.toBe(old[0].key);
  });
});
