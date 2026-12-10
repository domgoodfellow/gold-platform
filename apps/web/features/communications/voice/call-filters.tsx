import type { CallFilter } from '@/lib/domain/reception/calls';
import { calendarDate, shiftDate, todayInZone, zonedDayRange } from '@/lib/domain/scheduling/window';

/**
 * The filters of the call history, written in the address so a filtered view can be linked to and
 * survives a reload. Every one is read by the database query behind the list; none narrows rows
 * that were fetched whole. `CallHistoryFilters` (`call-history-filters.tsx`) is their control.
 */

type Query = Record<string, string | string[] | undefined>;

const DIRECTIONS = ['inbound', 'outbound'] as const;
const STATES = ['active', 'missed', 'completed'] as const;
const WHENS = ['today', 'week', 'month'] as const;

export type CallParams = {
  q?: string;
  direction?: (typeof DIRECTIONS)[number];
  state?: (typeof STATES)[number];
  when?: (typeof WHENS)[number];
  number?: string;
  member?: string;
  wrap?: '1';
  followup?: '1';
  from?: string;
  to?: string;
};

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function pick<T extends string>(value: string | undefined, allowed: readonly T[]): T | undefined {
  return allowed.find((candidate) => candidate === value);
}

/** Anything in the address that is not a value this screen offers is ignored rather than trusted. */
export function parseCallParams(query: Query): { params: CallParams; cursor: string | null } {
  const params: CallParams = {};
  const search = first(query.q)?.slice(0, 100).trim();
  if (search) params.q = search;
  const direction = pick(first(query.direction), DIRECTIONS);
  const state = pick(first(query.state), STATES);
  const when = pick(first(query.when), WHENS);
  const number = first(query.number);
  const member = first(query.member);
  if (direction) params.direction = direction;
  if (state) params.state = state;
  if (when) params.when = when;
  if (number && /^[0-9a-f-]{36}$/.test(number)) params.number = number;
  if (member && /^[0-9a-f-]{36}$/.test(member)) params.member = member;
  if (first(query.wrap) === '1') params.wrap = '1';
  if (first(query.followup) === '1') params.followup = '1';
  const from = calendarDate(first(query.from)), to = calendarDate(first(query.to));
  if (from && to && from < to) { params.from = from; params.to = to; }
  return { params, cursor: first(query.cursor) ?? null };
}

export function callFilterFromParams(params: CallParams, timeZone: string): CallFilter {
  const today = todayInZone(timeZone);
  const daysBack = params.when === 'week' ? 6 : params.when === 'month' ? 29 : 0;
  return {
    direction: params.direction,
    state: params.state,
    phoneNumberId: params.number,
    membershipId: params.member,
    needsWrapUp: params.wrap === '1',
    needsFollowUp: params.followup === '1',
    search: params.q,
    since: params.from ? zonedDayRange(params.from, timeZone).startsAt : params.when ? zonedDayRange(shiftDate(today, -daysBack), timeZone).startsAt : undefined,
    until: params.to ? zonedDayRange(params.to, timeZone).startsAt : params.when ? zonedDayRange(today, timeZone).endsAt : undefined,
  };
}

export function callsHref(base: string, params: CallParams, cursor?: string | null): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  if (cursor) search.set('cursor', cursor);
  const text = search.toString();
  return text ? `${base}?${text}` : base;
}
