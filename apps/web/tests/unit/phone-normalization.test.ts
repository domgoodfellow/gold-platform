import { describe, expect, it, vi } from 'vitest';
import { normalizePhoneNumber, requirePhoneNumber } from '@/lib/phone';
import { createContact, updateContact } from '@/lib/domain/contacts/contacts';
import { dialerContactCandidates } from '@/lib/domain/reception/calls';
import type { Db } from '@/lib/db/types';

// Phone command serialization, not a database authorization substitute.
vi.mock('@/lib/domain/fields/field-definitions', () => ({ resolveCustom: async () => ({}) }));

describe('canonical telephone normalization', () => {
  it.each(['4385035265', '(438)503-5265', '1 438 503 5265', '+1 (438) 503-5265'])('normalizes %s using the explicit Canadian dialing default', value => {
    expect(normalizePhoneNumber(value)).toBe('+14385035265');
    expect(requirePhoneNumber(value)).toBe('+14385035265');
  });
  it('preserves explicit international country codes and supports a specified national dialing country', () => {
    expect(normalizePhoneNumber('+44 20 7946 0000')).toBe('+442079460000');
    expect(normalizePhoneNumber('020 7946 0000', 'GB')).toBe('+442079460000');
    expect(normalizePhoneNumber('020 7946 0000')).toBeNull();
  });
  it.each(['12345', '+9994385035265', '+143850352650', '+14385035265 ext 12', 'Call 4385035265', '+3312345', ''])('refuses invalid or ambiguous input %s', value => {
    expect(normalizePhoneNumber(value)).toBeNull();
    expect(() => requirePhoneNumber(value)).toThrow(/valid phone number/);
  });
});

describe('server phone boundaries', () => {
  const database = () => {
    const rpc = vi.fn().mockResolvedValue({ data: 'contact', error: null });
    const db = { auth: { getUser: async () => ({ data: { user: { id: 'caller' } }, error: null }) }, rpc } as unknown as Db;
    return { db, rpc };
  };
  it('normalizes contact creation and editing before the persistence command', async () => {
    const { db, rpc } = database();
    await createContact(db, { organizationId: 'org', name: 'Synthetic contact', phone: '4385035265' });
    expect(rpc).toHaveBeenLastCalledWith('create_contact', expect.objectContaining({ p_organization_id: 'org', p_phone: '+14385035265' }));
    await updateContact(db, { organizationId: 'org', customerId: 'contact', contactType: 'person', name: 'Synthetic contact', phone: '+44 20 7946 0000' });
    expect(rpc).toHaveBeenLastCalledWith('update_crm_contact', expect.objectContaining({ p_phone: '+442079460000' }));
  });
  it('rejects invalid contact input on the server even when browser validation is bypassed', async () => {
    const { db, rpc } = database();
    await expect(createContact(db, { organizationId: 'org', name: 'Synthetic contact', phone: '12345' })).rejects.toThrow(/valid phone number/);
    expect(rpc).not.toHaveBeenCalled();
  });
  it('passes canonical input to the existing scoped contact matcher', async () => {
    const { db, rpc } = database();
    rpc.mockResolvedValue({ data: [], error: null });
    await dialerContactCandidates(db, { organizationId: 'org', number: '(438)503-5265' });
    expect(rpc).toHaveBeenLastCalledWith('dialer_contact_candidates', { p_organization_id: 'org', p_number: '+14385035265' });
  });
});
