import { describe, expect, it } from 'vitest';
import { ATTRIBUTION_KINDS, attributionHref, mayAttribute } from '@/lib/domain/finance/expense-attributions';

describe('expense attribution kinds', () => {
  it('supports only the four records Slice 1A links, each with its own destination', () => {
    expect(ATTRIBUTION_KINDS).toEqual(['contact', 'work_item', 'work_type', 'campaign']);
    expect(ATTRIBUTION_KINDS.map(kind => attributionHref('org', kind, 'id'))).toEqual([
      '/organizations/org/crm/contacts/id', '/organizations/org/work/id', '/organizations/org/work?type=id', '/organizations/org/marketing/campaigns/id',
    ]);
  });
  it('asks for the permission that reads each kind, as the database command does', () => {
    expect(ATTRIBUTION_KINDS.filter(kind => mayAttribute(kind, ['financial_record.manage']))).toEqual(['work_item', 'work_type']);
    expect(mayAttribute('contact', ['customer.read'])).toBe(true);
    expect(mayAttribute('campaign', ['marketing.read'])).toBe(true);
    expect(mayAttribute('campaign', ['marketing.manage'])).toBe(true);
  });
});
