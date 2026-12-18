import { describe, expect, it } from 'vitest';
import { parseActivityFilter } from '@/lib/domain/timeline/timeline';

/** A contextual Activity filter arrives from the browser: only parts Activity understands are kept. */
describe('organization Activity filters', () => {
  const id = '11111111-1111-4111-8111-111111111111';

  it('keeps a supported record or business area', () => {
    expect(parseActivityFilter({ entity: { type: 'customer', id } })).toEqual({ entity: { type: 'customer', id } });
    expect(parseActivityFilter({ entity: { type: 'work_item', id }, area: 'work' })).toEqual({ entity: { type: 'work_item', id }, area: 'work' });
    expect(parseActivityFilter({ area: 'finance' })).toEqual({ area: 'finance' });
    expect(parseActivityFilter({ scope: 'customers' })).toEqual({ scope: 'customers' });
  });

  it('drops anything else rather than guessing, so an unknown filter shows nothing narrower than it may', () => {
    expect(parseActivityFilter(undefined)).toEqual({});
    expect(parseActivityFilter('customer')).toEqual({});
    expect(parseActivityFilter({ entity: { type: 'invoice', id } })).toEqual({});
    expect(parseActivityFilter({ entity: { type: 'customer', id: 'not-a-uuid' } })).toEqual({});
    expect(parseActivityFilter({ entity: { type: 'customer', id: `${id}' or 1=1` } })).toEqual({});
    expect(parseActivityFilter({ area: 'ai' })).toEqual({});
    expect(parseActivityFilter({ scope: 'all-records' })).toEqual({});
  });
});
