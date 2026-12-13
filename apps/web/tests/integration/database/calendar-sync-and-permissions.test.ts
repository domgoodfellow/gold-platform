import { randomUUID } from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { foundBusiness } from '@/tests/support/founding';
import { createRole, assignRole } from '@/lib/domain/tenancy/roles';
import { addMember } from '@/lib/domain/tenancy/members';
import { recordConnection } from '@/lib/domain/integrations/connections';
import {
  assignCalendarEvent, cancelCalendarEvent, listCalendarEvents, resolveCalendarConflict, retryCalendarEventPush, saveCalendarEvent,
} from '@/lib/domain/calendar/events';
import { configureCalendarSync, listExternalCalendarEvents } from '@/lib/domain/calendar/connected-calendars';
import type { Database } from '@/lib/db/types';

/**
 * Calendar permissions, assignment, attribution and Google write-back (ADR-065) under real row
 * security and the real machine role. Google itself is not involved: the integration runtime's
 * calls are made here directly as `integration_operator`, with the payloads its adapter produces.
 */
const url = process.env.SUPABASE_URL!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type Account = { db: SupabaseClient<Database>; email: string; id: string };
async function account(label: string): Promise<Account> {
  const email = `calendar-${label}-${randomUUID()}@example.test`, password = randomUUID();
  const user = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (user.error) throw user.error;
  const db = createClient<Database>(url, process.env.SUPABASE_ANON_KEY!, options);
  const login = await db.auth.signInWithPassword({ email, password });
  if (login.error) throw login.error;
  return { db, email, id: user.data.user.id };
}

let pg: Client;
async function machine<T = Record<string, unknown>>(sql: string, values: unknown[] = []): Promise<T[]> {
  await pg.query('begin');
  try {
    await pg.query('set local role integration_operator');
    const answer = await pg.query(sql, values);
    await pg.query('commit');
    return answer.rows as T[];
  } catch (error) { await pg.query('rollback'); throw error; }
}

const WRITE_SCOPES = ['openid', 'https://www.googleapis.com/auth/calendar.readonly', 'https://www.googleapis.com/auth/calendar.events'];
const within = { startsAt: '2027-03-01T00:00:00Z', endsAt: '2027-04-01T00:00:00Z' };
const fields = (organizationId: string, title = 'Planning') => ({
  organizationId, workspace: 'crm' as const, title, startsAt: '2027-03-04T14:00:00Z', endsAt: '2027-03-04T15:00:00Z',
});
const google = (id: string, extra: Record<string, unknown> = {}) => ({
  external_id: id, deleted: false, title: 'Supplier call', notes: null, all_day: false, start_date: null, end_date: null,
  starts_at: '2027-03-10T15:00:00Z', ends_at: '2027-03-10T16:00:00Z', etag: `"${randomUUID()}"`, updated: new Date().toISOString(),
  recurring: false, gildops_event_id: null, ...extra,
});

describe('calendar permissions, assignment and Google write-back under real authority', () => {
  let owner: Account, member: Account, viewer: Account, assigner: Account, outsider: Account;
  let org: string, otherOrg: string, connection: string, calendar: string, readerCalendar: string;
  let memberMembership: string, ownerMembership: string, memberRole: string, reducedRole: string;

  async function claimSync() {
    await pg.query("update public.integration_resource_syncs set lease_id=null, lease_until=null, state='idle' where resource_id=$1", [calendar]);
    return (await machine<{ job: { lease_id: string } }>('select public.claim_integration_resource_sync($1) as job', [calendar]))[0].job;
  }
  async function inbound(events: unknown[]) {
    const job = await claimSync();
    const [{ result }] = await machine<{ result: Record<string, number | string> }>(
      'select public.reconcile_calendar_inbound($1,$2,$3) as result', [calendar, job.lease_id, JSON.stringify(events)]);
    await machine("select public.commit_integration_resource_sync($1,$2,'[]','{}',true,false,null)", [calendar, job.lease_id]);
    return result;
  }
  async function claimPushes(eventId?: string) {
    return (await machine<{ items: Record<string, string>[] }>('select public.claim_calendar_pushes($1, 20) as items', [eventId ?? null]))[0].items;
  }
  async function complete(item: Record<string, string>, outcome: string, etag: string | null = '"pushed"', error: string | null = null) {
    await machine('select public.complete_calendar_push($1,$2,$3,$4,$5,null,$6)', [item.event_id, item.lease_id, outcome, item.hash, etag, error]);
  }
  async function link(eventId: string) {
    return (await pg.query('select * from public.calendar_event_links where event_id=$1', [eventId])).rows[0];
  }
  async function linked(externalId: string): Promise<string> {
    return (await pg.query('select event_id from public.calendar_event_links where resource_id=$1 and external_id=$2', [calendar, externalId])).rows[0].event_id;
  }
  async function event(id: string) {
    return (await pg.query('select * from public.calendar_events where id=$1', [id])).rows[0];
  }

  beforeAll(async () => {
    pg = new Client(process.env.SUPABASE_DB_URL); await pg.connect();
    [owner, member, viewer, assigner, outsider] = await Promise.all(['owner', 'member', 'viewer', 'assigner', 'outsider'].map(account));
    org = await foundBusiness({ ownerEmail: owner.email, name: 'Calendar sync test', currency: 'CAD', timezone: 'America/Toronto' });
    otherOrg = await foundBusiness({ ownerEmail: outsider.email, name: 'Other calendar business', currency: 'CAD' });
    memberRole = await createRole(owner.db, { organizationId: org, name: 'Scheduler', capabilities: ['calendar.read', 'calendar.event.create'] });
    reducedRole = await createRole(owner.db, { organizationId: org, name: 'Calendar viewer', capabilities: ['calendar.read'] });
    const assignerRole = await createRole(owner.db, { organizationId: org, name: 'Coordinator', capabilities: ['calendar.read', 'calendar.event.create', 'calendar.event.assign'] });
    await addMember(owner.db, { organizationId: org, email: member.email, roleId: memberRole });
    await addMember(owner.db, { organizationId: org, email: viewer.email, roleId: reducedRole });
    await addMember(owner.db, { organizationId: org, email: assigner.email, roleId: assignerRole });
    const memberships = (await pg.query('select id, user_id from public.memberships where organization_id=$1', [org])).rows;
    memberMembership = memberships.find(row => row.user_id === member.id)!.id;
    ownerMembership = memberships.find(row => row.user_id === owner.id)!.id;

    connection = await recordConnection(owner.db, { organizationId: org, connectorKey: 'google_workspace' });
    await pg.query("update public.integration_connections set status='active', scopes=$2 where id=$1", [connection, WRITE_SCOPES]);
    calendar = (await machine<{ id: string }>("select public.record_managed_integration_resource($1,'google_calendar','team@group.calendar.google.com','Team','{\"access_role\":\"writer\"}') as id", [connection]))[0].id;
    readerCalendar = (await machine<{ id: string }>("select public.record_managed_integration_resource($1,'google_calendar','holidays@group','Holidays','{\"access_role\":\"reader\"}') as id", [connection]))[0].id;
    const enabled = await owner.db.rpc('configure_integration_resource_sync', { p_resource_id: calendar, p_enabled: true, p_parameters: {} });
    expect(enabled.error).toBeNull();
  });
  afterAll(async () => {
    if (!pg) return;
    await pg.query('update public.integration_resource_syncs set enabled=false where organization_id=$1', [org]);
    await pg.query("update public.integration_connections set status='disconnected' where id=$1", [connection]);
    await pg.end();
  });

  it('gives the founding role every calendar permission', async () => {
    const { rows } = await pg.query(`select r.capabilities from public.roles r join public.memberships m on m.role_id=r.id where m.id=$1`, [ownerMembership]);
    expect(rows[0].capabilities).toEqual(expect.arrayContaining(['calendar.read', 'calendar.event.create', 'calendar.event.manage', 'calendar.event.assign', 'calendar.configure']));
  });

  it('separates viewing, creating, editing anyone’s and assigning, at the database', async () => {
    const own = await saveCalendarEvent(member.db, { ...fields(org), assigneeMembershipId: memberMembership });
    expect(await event(own)).toMatchObject({ created_by: member.id, assignee_membership_id: memberMembership, acting_principal: 'person', origin: 'gildops' });
    await expect(saveCalendarEvent(member.db, { ...fields(org), assigneeMembershipId: ownerMembership })).rejects.toThrow();
    const owners = await saveCalendarEvent(owner.db, fields(org, 'Owner meeting'));
    await expect(saveCalendarEvent(member.db, { ...fields(org, 'Taken over'), id: owners })).rejects.toThrow();
    await expect(cancelCalendarEvent(member.db, { organizationId: org, id: owners })).rejects.toThrow();
    await expect(assignCalendarEvent(member.db, { organizationId: org, id: owners, assigneeMembershipId: memberMembership })).rejects.toThrow();
    // Assigned to them, they may now change it; reassignment is logged with both sides.
    await assignCalendarEvent(assigner.db, { organizationId: org, id: owners, assigneeMembershipId: memberMembership });
    await saveCalendarEvent(member.db, { ...fields(org, 'Owner meeting, moved'), id: owners, assigneeMembershipId: memberMembership });
    const log = (await pg.query("select actor_id, action, payload from public.events where entity_id=$1 order by occurred_at", [owners])).rows;
    expect(log.map(row => row.action)).toEqual(['calendar_event.created', 'calendar_event.assigned', 'calendar_event.updated']);
    expect(log[1]).toMatchObject({ actor_id: assigner.id, payload: { from: null, to: memberMembership } });
    // Viewing only.
    expect((await listCalendarEvents(viewer.db, { organizationId: org, within })).some(e => e.id === owners)).toBe(true);
    await expect(saveCalendarEvent(viewer.db, fields(org))).rejects.toThrow();
    // A manager edits anyone's event; attribution never moves.
    await saveCalendarEvent(owner.db, { ...fields(org, 'Corrected'), id: own, assigneeMembershipId: memberMembership });
    expect(await event(own)).toMatchObject({ title: 'Corrected', created_by: member.id, updated_by: owner.id });
  });

  it('withdraws authority when a role changes, and refuses direct writes and forged attribution', async () => {
    const id = await saveCalendarEvent(member.db, fields(org));
    await assignRole(owner.db, { membershipId: memberMembership, roleId: reducedRole });
    try {
      await expect(saveCalendarEvent(member.db, { ...fields(org, 'After revocation'), id })).rejects.toThrow();
      await expect(cancelCalendarEvent(member.db, { organizationId: org, id })).rejects.toThrow();
    } finally { await assignRole(owner.db, { membershipId: memberMembership, roleId: memberRole }); }
    expect((await member.db.from('calendar_events').update({ title: 'Direct' }).eq('id', id)).error).not.toBeNull();
    expect((await owner.db.from('calendar_events').insert({ organization_id: org, workspace: 'crm', title: 'Direct', starts_at: within.startsAt, ends_at: within.endsAt, created_by: owner.id })).error).not.toBeNull();
    expect((await owner.db.from('calendar_event_links').insert({ organization_id: org, event_id: id, resource_id: calendar, external_id: 'forged1', state: 'in_sync' })).error).not.toBeNull();
    expect((await owner.db.from('calendar_sync_settings').insert({ organization_id: org, resource_id: calendar, mode: 'two_way', workspace: 'crm' })).error).not.toBeNull();
    // Only a person or a person confirming the assistant: never a synchronization or an automation from a session.
    for (const principal of ['synchronization', 'automation']) {
      const forged = await owner.db.rpc('save_calendar_event', { p_organization_id: org, p_id: null as unknown as string, p_workspace: 'crm', p_title: 'Forged',
        p_starts_at: within.startsAt, p_ends_at: '2027-03-01T01:00:00Z', p_acting_principal: principal });
      expect(forged.error).not.toBeNull();
    }
    const proposed = await saveCalendarEvent(member.db, { ...fields(org, 'From the assistant'), actingPrincipal: 'assistant' });
    expect(await event(proposed)).toMatchObject({ created_by: member.id, acting_principal: 'assistant' });
    // The machine doors are not a session's.
    for (const sql of ["reconcile_calendar_inbound", "claim_calendar_pushes", "complete_calendar_push"]) {
      const { rows } = await pg.query(`select has_function_privilege('authenticated', p.oid, 'execute') as allowed from pg_proc p where p.proname=$1`, [sql]);
      expect(rows[0].allowed, sql).toBe(false);
    }
  });

  it('keeps another business out entirely', async () => {
    const id = await saveCalendarEvent(owner.db, fields(org));
    expect((await listCalendarEvents(outsider.db, { organizationId: org, within }))).toEqual([]);
    await expect(saveCalendarEvent(outsider.db, fields(org))).rejects.toThrow();
    await expect(saveCalendarEvent(outsider.db, { ...fields(org), id })).rejects.toThrow();
    await expect(assignCalendarEvent(outsider.db, { organizationId: org, id, assigneeMembershipId: null })).rejects.toThrow();
    await expect(configureCalendarSync(outsider.db, { resourceId: calendar, mode: 'two_way', conflictPolicy: 'flag', workspace: 'crm' })).rejects.toThrow();
    // Its own business cannot point an event at this business's calendar.
    await expect(saveCalendarEvent(outsider.db, { ...fields(otherOrg), googleResourceId: calendar })).rejects.toThrow();
    expect((await outsider.db.from('calendar_event_links').select('event_id').eq('organization_id', org)).data).toEqual([]);
  });

  it('allows write-back only with the calendar permission, a write sign-in and write access to the calendar', async () => {
    await expect(configureCalendarSync(member.db, { resourceId: calendar, mode: 'two_way', conflictPolicy: 'flag', workspace: 'crm' })).rejects.toThrow();
    await expect(configureCalendarSync(owner.db, { resourceId: readerCalendar, mode: 'publish', conflictPolicy: 'flag', workspace: 'crm' }))
      .rejects.toThrow('cannot change events');
    await pg.query('update public.integration_connections set scopes=$2 where id=$1', [connection, ['openid', 'https://www.googleapis.com/auth/calendar.readonly']]);
    try {
      await expect(configureCalendarSync(owner.db, { resourceId: calendar, mode: 'two_way', conflictPolicy: 'flag', workspace: 'crm' })).rejects.toThrow('Reconnect');
    } finally { await pg.query('update public.integration_connections set scopes=$2 where id=$1', [connection, WRITE_SCOPES]); }
    await expect(configureCalendarSync(owner.db, { resourceId: calendar, mode: 'two_way', conflictPolicy: 'flag', workspace: null })).rejects.toThrow('workspace');
  });

  it('reads an import-only calendar in place and creates no native event for it', async () => {
    const job = await claimSync();
    await machine("select public.commit_integration_resource_sync($1,$2,$3,'{}',true,false,null)", [calendar, job.lease_id, JSON.stringify([
      { external_id: 'imported1', display_name: 'Dentist', deleted: false, metadata: { id: 'imported1', summary: 'Dentist', start: { dateTime: '2027-03-12T14:00:00Z' }, end: { dateTime: '2027-03-12T15:00:00Z' } } },
      { external_id: 'series1', display_name: 'Standup', deleted: false, metadata: { id: 'series1', summary: 'Standup', recurrence: ['RRULE:FREQ=DAILY'], start: { dateTime: '2026-01-01T14:00:00Z' }, end: { dateTime: '2026-01-01T14:15:00Z' } } },
      { external_id: 'holiday1', display_name: 'Holiday', deleted: false, metadata: { id: 'holiday1', summary: 'Holiday', start: { date: '2027-03-15' }, end: { date: '2027-03-16' } } },
    ])]);
    const read = await listExternalCalendarEvents(viewer.db, { organizationId: org, within });
    expect(read.events.map(e => [e.externalId, e.allDay])).toEqual([['imported1', false], ['holiday1', true]]);
    expect(read.events[1].startsAt).toBe('2027-03-15T04:00:00+00:00'); // midnight in Toronto
    expect(read.recurringSeries).toBe(1);
    expect((await pg.query("select count(*)::int as n from public.calendar_events where organization_id=$1 and origin='external'", [org])).rows[0].n).toBe(0);
    expect((await listExternalCalendarEvents(outsider.db, { organizationId: org, within })).events).toEqual([]);
  });

  describe('two-way', () => {
    beforeAll(async () => { await configureCalendarSync(owner.db, { resourceId: calendar, mode: 'two_way', conflictPolicy: 'flag', workspace: 'crm' }); });

    it('brings a Google event in once, attributed to synchronization, however often the page is applied', async () => {
      const page = [google('gevent1'), google('series2', { recurring: true }), google('gone0', { deleted: true })];
      expect(await inbound(page)).toMatchObject({ imported: 1 });
      expect(await inbound(page)).toMatchObject({ imported: 0, updated: 0 });
      const rows = (await pg.query("select e.* from public.calendar_events e join public.calendar_event_links l on l.event_id=e.id where l.resource_id=$1 and l.external_id='gevent1'", [calendar])).rows;
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ origin: 'external', acting_principal: 'synchronization', created_by: null, workspace: 'crm', title: 'Supplier call' });
      // The import-only projection no longer shows this calendar: its events are native now.
      expect((await listExternalCalendarEvents(owner.db, { organizationId: org, within })).events).toEqual([]);
      const log = (await pg.query("select actor_id from public.events where entity_id=$1 and action='calendar_event.imported'", [rows[0].id])).rows;
      expect(log[0].actor_id).toBe('00000000-0000-4000-8000-0000000000a5');
    });

    it('applies a Google change when nothing changed here, and sends a change made here with the agreed etag', async () => {
      const g = google('gevent2');
      await inbound([g]);
      const id = await linked('gevent2');
      await inbound([{ ...g, title: 'Supplier call (moved)', etag: '"2"', starts_at: '2027-03-11T15:00:00Z', ends_at: '2027-03-11T16:00:00Z' }]);
      expect(await event(id)).toMatchObject({ title: 'Supplier call (moved)' });
      await saveCalendarEvent(owner.db, { ...fields(org, 'Renamed here'), id });
      expect((await link(id)).state).toBe('pending_push');
      const [item] = await claimPushes(id);
      expect(item).toMatchObject({ operation: 'patch', etag: '"2"', external_id: 'gevent2', calendar_id: 'team@group.calendar.google.com', title: 'Renamed here' });
      expect(await claimPushes(id)).toEqual([]); // leased: a second worker gets nothing
      await complete(item, 'sent', '"3"');
      expect(await link(id)).toMatchObject({ state: 'in_sync', remote_etag: '"3"' });
      // Our own change coming back is not a conflict and changes nothing.
      await inbound([{ ...g, title: 'Renamed here', etag: '"3"', starts_at: '2027-03-04T14:00:00Z', ends_at: '2027-03-04T15:00:00Z' }]);
      expect((await link(id)).state).toBe('in_sync');
    });

    it('flags a change made in both places for a person, and refuses edits until it is decided', async () => {
      const g = google('gevent3');
      await inbound([g]);
      const id = await linked('gevent3');
      await saveCalendarEvent(owner.db, { ...fields(org, 'Ours'), id });
      await inbound([{ ...g, title: 'Theirs', etag: '"t"' }]);
      expect(await link(id)).toMatchObject({ state: 'conflict' });
      expect((await event(id)).title).toBe('Ours');
      await expect(saveCalendarEvent(owner.db, { ...fields(org, 'Again'), id })).rejects.toThrow('version');
      await expect(resolveCalendarConflict(viewer.db, { organizationId: org, id, keep: 'google' })).rejects.toThrow();
      await resolveCalendarConflict(owner.db, { organizationId: org, id, keep: 'google' });
      expect((await event(id)).title).toBe('Theirs');
      expect(await link(id)).toMatchObject({ state: 'in_sync', remote_etag: '"t"', conflict: null });
    });

    it('lets the event’s origin or the latest change win when the calendar says so', async () => {
      await configureCalendarSync(owner.db, { resourceId: calendar, mode: 'two_way', conflictPolicy: 'origin', workspace: 'crm' });
      const g = google('gevent4');
      await inbound([g]);
      const id = await linked('gevent4');
      await saveCalendarEvent(owner.db, { ...fields(org, 'Ours'), id });
      await inbound([{ ...g, title: 'Google wins: it came from Google', etag: '"o"' }]);
      expect(await event(id)).toMatchObject({ title: 'Google wins: it came from Google' });

      await configureCalendarSync(owner.db, { resourceId: calendar, mode: 'two_way', conflictPolicy: 'latest', workspace: 'crm' });
      await saveCalendarEvent(owner.db, { ...fields(org, 'Newer here'), id });
      await inbound([{ ...g, title: 'Older in Google', etag: '"l"', updated: '2020-01-01T00:00:00Z' }]);
      expect(await event(id)).toMatchObject({ title: 'Newer here' });
      expect(await link(id)).toMatchObject({ state: 'pending_push', remote_etag: '"l"' });
      await configureCalendarSync(owner.db, { resourceId: calendar, mode: 'two_way', conflictPolicy: 'flag', workspace: 'crm' });
    });

    it('cancels here what was deleted in Google, and deletes in Google what was cancelled here', async () => {
      const g = google('gevent5');
      await inbound([g]);
      const id = await linked('gevent5');
      await inbound([{ external_id: 'gevent5', deleted: true }]);
      expect(await event(id)).toMatchObject({ status: 'cancelled' });
      expect((await link(id)).state).toBe('external_deleted');

      const h = google('gevent6');
      await inbound([h]);
      const other = await linked('gevent6');
      await cancelCalendarEvent(owner.db, { organizationId: org, id: other });
      const [item] = await claimPushes(other);
      expect(item).toMatchObject({ operation: 'delete', external_id: 'gevent6' });
      await complete(item, 'sent', null);
      expect((await link(other)).state).toBe('in_sync');
    });

    it('backs off, then gives up with a reason a person can act on, and sends again when asked', async () => {
      const g = google('gevent7');
      await inbound([g]);
      const id = await linked('gevent7');
      await saveCalendarEvent(owner.db, { ...fields(org, 'Retry me'), id });
      let [item] = await claimPushes(id);
      await complete(item, 'retry', null, 'Google Calendar could not be reached');
      const waiting = await link(id);
      expect(waiting).toMatchObject({ state: 'pending_push', attempts: 1 });
      expect(new Date(waiting.next_attempt_at).getTime()).toBeGreaterThan(Date.now());
      await pg.query('update public.calendar_event_links set next_attempt_at=now() where event_id=$1', [id]);
      [item] = await claimPushes(id);
      await complete(item, 'changed_in_google', null);
      expect((await pg.query('select next_run_at <= now() as due from public.integration_resource_syncs where resource_id=$1', [calendar])).rows[0].due).toBe(true);
      await pg.query('update public.calendar_event_links set next_attempt_at=now() where event_id=$1', [id]);
      [item] = await claimPushes(id);
      await complete(item, 'failed', null, 'Google did not allow the change. Reconnect this account and check its access to the calendar.');
      expect(await link(id)).toMatchObject({ state: 'error' });
      await retryCalendarEventPush(owner.db, { organizationId: org, id });
      expect((await link(id)).state).toBe('pending_push');
    });

    it('refuses a reconcile without the current lease', async () => {
      await expect(machine('select public.reconcile_calendar_inbound($1,$2,$3)', [calendar, randomUUID(), JSON.stringify([google('late1')])])).rejects.toThrow('lease');
    });
  });

  describe('publish only', () => {
    beforeAll(async () => { await configureCalendarSync(owner.db, { resourceId: calendar, mode: 'publish', conflictPolicy: 'flag', workspace: 'crm' }); });

    it('creates the Google copy under the event’s own id, and puts GildOps’ version back over a Google edit', async () => {
      const id = await saveCalendarEvent(member.db, { ...fields(org, 'Published'), allDay: true, googleResourceId: calendar });
      const [item] = await claimPushes(id);
      expect(item).toMatchObject({ operation: 'insert', external_id: id.replaceAll('-', ''), all_day: true, start_date: '2027-03-04', end_date: '2027-03-05' });
      await complete(item, 'sent', '"p1"');
      await inbound([google(id.replaceAll('-', ''), { title: 'Edited in Google', etag: '"p2"' })]);
      expect(await event(id)).toMatchObject({ title: 'Published' });
      expect(await link(id)).toMatchObject({ state: 'pending_push', remote_etag: '"p2"' });
      // Google events that GildOps did not publish are not brought in.
      expect(await inbound([google('notours1')])).toMatchObject({ imported: 0 });
    });

    it('refuses publishing to a calendar that only imports', async () => {
      await expect(saveCalendarEvent(owner.db, { ...fields(org), googleResourceId: readerCalendar })).rejects.toThrow('publishes');
    });

    it('stops sending once the calendar goes back to import only', async () => {
      const id = await saveCalendarEvent(owner.db, { ...fields(org, 'Last one'), googleResourceId: calendar });
      await configureCalendarSync(owner.db, { resourceId: calendar, mode: 'import', conflictPolicy: 'flag', workspace: null });
      expect((await link(id)).state).toBe('detached');
      expect(await claimPushes(id)).toEqual([]);
    });
  });
});
