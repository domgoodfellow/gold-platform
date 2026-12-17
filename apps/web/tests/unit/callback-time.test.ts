import { describe, expect, it } from 'vitest';
import { exactLocalDateTimeToInstant } from '@/lib/domain/scheduling/window';
import { laterWallTime } from '@/features/communications/voice/schedule-callback';
import { callListEntryName, callListEntryNumber, UNKNOWN_CALLER } from '@/lib/domain/tasks/call-list-views';

/**
 * A callback's time is a promise to a caller, written in the business's own zone. A time the
 * clocks skip is refused rather than moved; a time that happens twice means the first.
 */
describe('a callback time in the business’s zone', () => {
  it('means the business’s wall time, in standard and in summer time', () => {
    expect(exactLocalDateTimeToInstant('2026-01-15T09:00', 'America/Toronto')).toBe('2026-01-15T14:00:00.000Z');
    expect(exactLocalDateTimeToInstant('2026-07-15T09:00', 'America/Toronto')).toBe('2026-07-15T13:00:00.000Z');
    expect(exactLocalDateTimeToInstant('2026-07-15 09:00', 'Europe/London')).toBe('2026-07-15T08:00:00.000Z');
  });

  it('refuses the hour skipped when clocks go forward, rather than moving it', () => {
    // 8 March 2026: Toronto goes from 02:00 straight to 03:00.
    expect(exactLocalDateTimeToInstant('2026-03-08T02:30', 'America/Toronto')).toBeNull();
    expect(exactLocalDateTimeToInstant('2026-03-08T03:00', 'America/Toronto')).toBe('2026-03-08T07:00:00.000Z');
  });

  it('takes the first of a time that happens twice when clocks go back', () => {
    // 1 November 2026: 01:30 in Toronto happens in summer time, then again in standard time.
    expect(exactLocalDateTimeToInstant('2026-11-01T01:30', 'America/Toronto')).toBe('2026-11-01T05:30:00.000Z');
  });

  it('works in zones with half- and quarter-hour offsets, in summer as well', () => {
    expect(exactLocalDateTimeToInstant('2026-07-15T09:00', 'America/St_Johns')).toBe('2026-07-15T11:30:00.000Z');
    expect(exactLocalDateTimeToInstant('2026-01-15T09:00', 'America/St_Johns')).toBe('2026-01-15T12:30:00.000Z');
    expect(exactLocalDateTimeToInstant('2026-07-15T09:00', 'Asia/Kathmandu')).toBe('2026-07-15T03:15:00.000Z');
    expect(exactLocalDateTimeToInstant('2026-01-15T09:00', 'Pacific/Chatham')).toBe('2026-01-14T19:15:00.000Z');
  });

  it('refuses anything that is not a date and a time', () => {
    for (const value of ['', 'soon', '2026-02-30T09:00', '2026-01-15', '2026-01-15T9:00', '2026-01-15T09:00:00Z']) {
      expect(exactLocalDateTimeToInstant(value, 'America/Toronto'), value).toBeNull();
    }
  });

  it('adds minutes to a wall time across midnight and month ends, leaving anything else alone', () => {
    expect(laterWallTime('2026-01-31T23:50', 15)).toBe('2026-02-01T00:05');
    expect(laterWallTime('2026-11-15T09:00', 60)).toBe('2026-11-15T10:00');
    expect(laterWallTime('nonsense', 60)).toBe('nonsense');
  });
});

describe('a call list entry’s caller', () => {
  const task = { id: 't', customerId: null, customerName: null } as never;
  const origin = { callId: 'c', startedAt: '2026-11-15T13:00:00Z', direction: 'inbound' as const, status: 'no_answer', returnNumber: '+16475550101' };

  it('is the contact when there is one, and otherwise an unknown caller on the call’s own number', () => {
    const known = { task, customer: { id: 'k', name: 'Kim', phone: '+14165550100', email: null }, standing: {} as never, origin };
    expect(callListEntryName(known)).toBe('Kim');
    expect(callListEntryNumber(known)).toBe('+14165550100');
    const unknown = { task, customer: null, standing: {} as never, origin };
    expect(callListEntryName(unknown)).toBe(UNKNOWN_CALLER);
    expect(callListEntryNumber(unknown)).toBe('+16475550101');
    // A withheld caller has no number to ring, and nothing is put in its place.
    expect(callListEntryNumber({ ...unknown, origin: { ...origin, returnNumber: null } })).toBeNull();
  });
});
