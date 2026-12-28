import type { Db } from '@/lib/db/types';
import { HomeStudioSummarySchema } from '@/lib/application/home/studio-summary-schema';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';
import type { Counted } from '@/lib/domain/counted';
import { listContacts } from '@/lib/domain/contacts/contacts';
import { listOpportunities } from '@/lib/domain/opportunities/opportunities';
import { listTasks, type CrmTask } from '@/lib/domain/tasks/tasks';
import { listWorkItems, type WorkItem } from '@/lib/domain/work-items/work-items';
import { evaluateWorkItems, describeShortfall } from '@/lib/domain/work-items/requirements';
import { RESOURCE_CLASS_LABELS } from '@/lib/domain/resources/resource-class';
import { workOperations } from '@/lib/application/work/operations';
import { listCallPage } from '@/lib/domain/reception/calls';
import { memberDisplayNames } from '@/lib/domain/tenancy/members';
import { UNKNOWN_CALLER } from '@/lib/domain/tasks/call-list-views';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { listInbox } from '@/lib/domain/reception/inbox';
import { readFinanceInvoices, readFinanceSummary } from '@/lib/domain/billing/finance-reads';
import { readFinancialTotals } from '@/lib/domain/reporting/financials';
import { deploymentReadiness } from '@/lib/domain/ai/agents';
import { listConnections } from '@/lib/domain/integrations/connections';
import { listConnectors } from '@/lib/domain/integrations/connectors';
import { settingsScopeHref } from '@/lib/route/settings';
import { configTarget, configTargetOffered } from '@/lib/navigation/workspaces';
import type { Capability } from '@/lib/domain/tenancy/capabilities';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { shiftDate, zonedDayRange, upcomingWindow } from '@/lib/domain/scheduling/window';
import { emptySource, type HomeAttentionItem, type HomeSource, type HomeSourceData, type HomeQuery, homePeriod } from './contracts';

export type ReadContext = { db: Db; organizationId: string; membershipId: string; resourceId: string | null; schedulable: boolean; date: string; timezone: string; now: string; query: HomeQuery; period: ReturnType<typeof homePeriod>; features: Set<string>; capabilities: Set<string>; assistantEntitled: boolean };
const LIMIT = 5;
// Plain labels for codes Home shows; a code is never printed as it is stored.
const CHANNEL_LABEL: Record<string, string> = { sms: 'Text', email: 'Email', voice: 'Call', whatsapp: 'WhatsApp', chat: 'Chat', web_chat: 'Chat', website_chat: 'Chat' };
const channelLabel = (channel: string) => CHANNEL_LABEL[channel] ?? channel.charAt(0).toUpperCase() + channel.slice(1).replaceAll('_', ' ');
const CONVERSATION_STATUS: Record<string, string> = { open: 'Open', waiting: 'Waiting', closed: 'Closed' };
const CASE_STATUS: Record<string, string> = { new: 'New', open: 'Open', waiting: 'Waiting' };
const INQUIRY_STATUS: Record<string, string> = { new: 'New', in_review: 'In review' };
const CASE_EVENT: Record<string, string> = { created: 'Case opened', status: 'Case moved', priority: 'Case priority changed', assignment: 'Case reassigned', reopened: 'Case reopened', closed: 'Case closed', resolved: 'Case resolved', escalated: 'Case escalated', note: 'Case note added', comment: 'Case note added' };
const AGENT_STATE: Record<string, string> = { Enabled: 'On', Configured: 'Not on yet', Unavailable: 'Not available' };
function countedTotal<T>(rows: Counted<T>): number {
  if (typeof rows.exactCount !== 'number') throw new DomainError('The source did not return an exact count.', 'home.count_unavailable');
  return rows.exactCount;
}
function checked<T>(result: { data: T | null; error: { message: string } | null }): T {
  if (result.error) throw fromDatabaseError(result.error, 'home.source_unavailable');
  if (result.data === null) throw new DomainError('The source returned no projection.', 'home.source_unavailable');
  return result.data;
}
function exact(result: { count: number | null; error: { message: string } | null }): number {
  if (result.error || result.count === null) throw new DomainError('The source did not return an exact count.', 'home.count_unavailable');
  return result.count;
}
export function attentionItem(c: ReadContext, source: HomeSource, kind: string, id: string, title: string, description: string, href: string, extra: Partial<HomeAttentionItem> = {}): HomeAttentionItem {
  const row: HomeAttentionItem = { key: `${source}:${kind === 'call-wrap-up' || kind === 'missed-call' ? 'call' : kind}:${id}`, organizationId: c.organizationId, source, category: kind, title, description, kind: 'task', urgency: 'normal', record: { kind, id }, destination: { href, label: 'Open' }, ...extra, overdue: false };
  // Overdue means an explicit deadline has passed; a record's age or last activity never makes it overdue.
  row.overdue = Boolean(extra.overdue && row.dueAt && row.dueAt < c.now);
  return row;
}
function followUp(c: ReadContext, f: CrmTask) {
  return attentionItem(c, 'CRM', 'follow-up', f.id, f.title, f.customerName, `/organizations/${c.organizationId}/crm/tasks?selected=${f.id}`, { dueAt: f.dueAt, ownerMembershipId: f.ownerMembershipId, ownerName: f.ownerName, overdue: f.dueAt < c.now, urgency: f.dueAt < c.now ? 'high' : 'normal' });
}
function workItem(c: ReadContext, w: WorkItem, category: string) {
  return attentionItem(c, 'Work', 'work-item', w.id, w.title, w.customer?.label ?? '', `/organizations/${c.organizationId}/work/${w.id}`, { category, status: w.status.label, dueAt: w.window?.startsAt, ownerMembershipId: w.resources.some(r => r.id === c.resourceId) ? c.membershipId : null, ownerName: w.resources.map(r => r.label).join(', ') || 'Unassigned' });
}
function obligations(data: HomeSourceData, items: HomeAttentionItem[], c: ReadContext) {
  const day = zonedDayRange(c.date, c.timezone), end = upcomingWindow(c.date, c.timezone).endsAt;
  for (const i of items) if (i.dueAt && i.dueAt >= day.startsAt && i.dueAt < end) {
    const row = { key: i.key, source: i.source, title: i.title, at: i.dueAt, context: [i.status, i.description].filter(Boolean).join(' · '), owner: i.ownerName ?? 'Unassigned', href: i.destination.href };
    if (i.dueAt < day.endsAt) data.today.push(row); else data.upcoming.push(row);
  }
}

export async function readCrm(c: ReadContext): Promise<HomeSourceData> {
  const d = emptySource('CRM'), base = `/organizations/${c.organizationId}`, day = zonedDayRange(c.date, c.timezone);
  const [customers, opportunities] = await Promise.all([
    listContacts(c.db, { organizationId: c.organizationId, limit: 1 }),
    listOpportunities(c.db, { organizationId: c.organizationId, kind: 'open', limit: 1 }),
  ]);
  d.metrics.push({ key: 'opportunities', label: 'Open opportunities', value: countedTotal(opportunities), definition: 'Current opportunities in stages classified Open', href: `${base}/crm/opportunities?kind=open` });
  d.performance.push({ key: 'customers', label: 'Contacts', value: countedTotal(customers), definition: 'All contacts', href: `${base}/crm/contacts` });
  if (!c.features.has('follow_ups')) return d;
  const scope = c.query.scope === 'mine' ? { ownerMembershipId: c.membershipId } : {};
  const cutoff = c.query.attention === 'all' ? day.endsAt : c.now;
  const [due, dated, next, mine] = await Promise.all([
    listTasks(c.db, { organizationId: c.organizationId, status: 'open', before: cutoff, ...scope, limit: LIMIT }),
    listTasks(c.db, { organizationId: c.organizationId, status: 'open', from: day.startsAt, before: day.endsAt, limit: 20 }),
    listTasks(c.db, { organizationId: c.organizationId, status: 'open', from: day.endsAt, before: upcomingWindow(c.date, c.timezone).endsAt, limit: 20 }),
    listTasks(c.db, { organizationId: c.organizationId, status: 'open', ownerMembershipId: c.membershipId, before: day.endsAt, limit: 3 }),
  ]);
  d.attention = due.map(f => followUp(c, f)); d.priorities = mine.map(f => followUp(c, f));
  d.categories.push({ key: 'follow-up', label: c.query.attention === 'all' ? 'Tasks due by today' : 'Overdue tasks', total: countedTotal(due), href: `${base}/crm/tasks?status=open&${c.query.attention === 'all' ? `to=${c.date}` : 'due=overdue'}${c.query.scope === 'mine' ? `&owner=${c.membershipId}` : ''}` });
  obligations(d, [...dated, ...next].map(f => followUp(c, f)), c);
  d.obligationTotals = { today: countedTotal(dated), upcoming: countedTotal(next) };
  return d;
}

export async function readWork(c: ReadContext): Promise<HomeSourceData> {
  const d = emptySource('Work'), base = `/organizations/${c.organizationId}`, day = zonedDayRange(c.date, c.timezone);
  if (!c.schedulable) {
    const active = await listWorkItems(c.db, { organizationId: c.organizationId, active: true, limit: 1 });
    d.metrics.push({ key: 'active-work', label: 'Active Work', value: countedTotal(active), definition: 'Open work · all dates', href: `${base}/work` });
    return d;
  }
  // The complete W3 read model owns day coverage/conflicts; Home never infers safety from a preview.
  const operations = await workOperations(c.db, c.organizationId, c.date, c.timezone);
  const scope = c.query.scope === 'mine' ? { resourceId: c.resourceId ?? '00000000-0000-0000-0000-000000000000' } : {};
  const shortfallIds = Object.entries(operations.coverage).filter(([, value]) => !value.satisfied).map(([id]) => id);
  const conflictIds = [...new Set(operations.day.resources.flatMap(lane => lane.booked.filter(booking => booking.availabilityProblem).map(booking => booking.workItemId)))];
  const [today, upcoming, mine, shortfalls, conflicts, unscheduled, unassigned] = await Promise.all([
    listWorkItems(c.db, { organizationId: c.organizationId, active: true, within: day, sort: 'schedule', limit: 20 }),
    listWorkItems(c.db, { organizationId: c.organizationId, active: true, within: upcomingWindow(c.date, c.timezone), sort: 'schedule', limit: 20 }),
    c.resourceId ? listWorkItems(c.db, { organizationId: c.organizationId, active: true, resourceId: c.resourceId, within: day, sort: 'schedule', limit: 10 }) : null,
    listWorkItems(c.db, { organizationId: c.organizationId, ids: shortfallIds, active: true, ...scope, sort: 'schedule', limit: LIMIT }),
    listWorkItems(c.db, { organizationId: c.organizationId, ids: conflictIds, active: true, ...scope, sort: 'schedule', limit: LIMIT }),
    listWorkItems(c.db, { organizationId: c.organizationId, active: true, scheduled: false, ...scope, limit: LIMIT }),
    c.query.scope === 'organization' ? listWorkItems(c.db, { organizationId: c.organizationId, active: true, scheduled: true, unassigned: true, limit: LIMIT }) : null,
  ]);
  d.metrics.push({ key: 'scheduled', label: 'Scheduled today', value: countedTotal(today), definition: 'Active Work overlapping this organization-local day, counted once regardless of resource count', href: `${base}/schedule?on=${c.date}&view=day` });
  const dayBookings = [...operations.day.resources.flatMap(lane => lane.booked), ...operations.day.unassigned];
  const continuingIds = new Set(dayBookings.filter(booking => booking.window.endsAt > day.endsAt).map(booking => booking.workItemId));
  let future = upcoming.filter(work => !continuingIds.has(work.id));
  // Continuing commitments belong to Today in Home. Refill the bounded preview if they occupied it.
  let offset = upcoming.length;
  while (future.length < 20 && offset < countedTotal(upcoming)) {
    const page = await listWorkItems(c.db, { organizationId: c.organizationId, active: true, within: upcomingWindow(c.date, c.timezone), sort: 'schedule', offset, limit: 20 });
    if (!page.length) break;
    future = [...future, ...page.filter(work => !continuingIds.has(work.id))]; offset += page.length;
  }
  for (const [rows, target] of [[today, d.today], [future.slice(0,20), d.upcoming]] as const) for (const w of rows) if (w.window) target.push({
    key: workItem(c, w, 'obligation').key, source: 'Work', title: w.title, at: w.window.startsAt, endsAt: w.window.endsAt,
    continuing: w.window.startsAt < day.startsAt, allDay: w.window.startsAt === day.startsAt && w.window.endsAt === day.endsAt,
    context: `${w.status.label}${w.customer ? ` - ${w.customer.label}` : ''}`, owner: w.resources.map(r => r.label).join(', ') || 'Unassigned', href: `${base}/work/${w.id}`,
  });
  d.obligationTotals = { today: countedTotal(today), upcoming: countedTotal(upcoming) - continuingIds.size };
  const staffing = await evaluateWorkItems(c.db, { organizationId: c.organizationId, items: unscheduled.map(w => ({ workItemId: w.id, typeId: w.type.id, resourceIds: w.resources.map(resource => resource.id) })) });
  const project = (w: WorkItem, category: string) => {
    const row = workItem(c, w, category);
    // Coverage and availability conflicts are problems; unscheduled or unassigned Work is ordinary dispatch work.
    if (category === 'scheduling-exception') row.kind = 'problem';
    row.destination = { href: `${base}/work/dispatch?on=${c.date}&selected=${w.id}${c.query.scope === 'mine' && c.resourceId ? `&resource=${c.resourceId}` : ''}`, label: 'Resolve in Dispatch' };
    const staffingGap = staffing.get(w.id);
    if (!w.window) return { ...row, description: `${staffingGap && !staffingGap.satisfied ? `Not yet staffed - ${describeShortfall(staffingGap, RESOURCE_CLASS_LABELS)}. ` : ''}Unscheduled; availability not assessed.` };
    const detail = [operations.coverage[w.id]?.shortfall, conflictIds.includes(w.id) ? 'Assigned resource is unavailable or outside working hours' : null].filter(Boolean);
    return { ...row, urgency: detail.length ? 'high' as const : 'normal' as const, description: detail.join(' - ') || (!w.window ? 'Not yet staffed or scheduled' : 'Scheduled without assigned resources') };
  };
  const affected = [...new Map([...shortfalls, ...conflicts].map(w => [w.id, project(w, 'scheduling-exception')])).values()];
  d.priorities = (mine ?? []).map(w => affected.find(row => row.record.id === w.id) ?? workItem(c, w, 'assigned-work'));
  if (c.query.attention !== 'overdue') {
    d.attention.push(...affected);
    for (const [key, label, rows, assignment] of [
      ['work-shortfall', 'Required resources missing today', shortfalls, 'shortfall'],
      ['work-conflict', 'Availability conflicts today', conflicts, 'conflict'],
    ] as const) d.categories.push({ key, label, total: countedTotal(rows), href: `${base}/work/dispatch?on=${c.date}&assignment=${assignment}${c.query.scope === 'mine' && c.resourceId ? `&resource=${c.resourceId}` : ''}` });
  }
  if (c.query.attention === 'all') {
    d.attention.push(...unscheduled.map(w => project(w, 'unscheduled-work')), ...(unassigned ?? []).map(w => project(w, 'unassigned-work')));
    d.categories.push({ key: 'unscheduled-work', label: 'Unscheduled Work', total: countedTotal(unscheduled), href: `${base}/work/dispatch?on=${c.date}&assignment=unscheduled${c.query.scope === 'mine' && c.resourceId ? `&resource=${c.resourceId}` : ''}` });
    if (unassigned) d.categories.push({ key: 'unassigned-work', label: 'Unassigned scheduled Work', total: countedTotal(unassigned), href: `${base}/work/dispatch?on=${c.date}&assignment=unassigned` });
  }
  return d;
}

export async function readSupportHome(c: ReadContext): Promise<HomeSourceData> {
  const d = emptySource('Support'), base = `/organizations/${c.organizationId}/support`, day = zonedDayRange(c.date, c.timezone);
  const columns = 'id,case_number,title,status,priority,assigned_membership_id,owner_name,customer_name,resolution_due_at,updated_at,escalated_at';
  const active = () => c.db.from('support_case_records').select(columns, { count: 'exact' }).eq('organization_id', c.organizationId).in('status', ['new', 'open', 'waiting']);
  const scoped = () => c.query.scope === 'mine' ? active().eq('assigned_membership_id', c.membershipId) : active();
  const filters = [
    { key: 'overdue', label: 'Overdue Cases', query: scoped().lt('resolution_due_at', c.now), href: '&attention=overdue' },
    ...(c.query.attention !== 'overdue' ? [
      { key: 'urgent', label: 'Urgent Cases', query: scoped().eq('priority', 'urgent'), href: '&attention=urgent' },
      { key: 'high', label: 'High-priority Cases', query: scoped().eq('priority', 'high'), href: '&priority=high' },
      { key: 'escalated', label: 'Escalated Cases', query: scoped().not('escalated_at', 'is', null), href: '&attention=escalated' },
    ] : []),
    ...(c.query.attention === 'all' && c.query.scope === 'organization' ? [{ key: 'unassigned', label: 'Unassigned Cases', query: scoped().is('assigned_membership_id', null), href: '&attention=unassigned' }] : []),
  ];
  const [queues, all, mine, dated, next, events] = await Promise.all([
    Promise.all(filters.map(f => f.query.order('resolution_due_at', { nullsFirst: false }).order('id').limit(LIMIT))),
    active().limit(1),
    active().eq('assigned_membership_id', c.membershipId).order('resolution_due_at', { nullsFirst: false }).order('id').limit(3),
    active().gte('resolution_due_at', day.startsAt).lt('resolution_due_at', day.endsAt).order('resolution_due_at').order('id').limit(20),
    active().gte('resolution_due_at', day.endsAt).lt('resolution_due_at', upcomingWindow(c.date, c.timezone).endsAt).order('resolution_due_at').order('id').limit(20),
    c.db.from('support_case_events').select('id,case_id,kind,occurred_at').eq('organization_id', c.organizationId).gte('occurred_at', homePeriod(c.date, c.timezone, 'week').since).lt('occurred_at', homePeriod(c.date, c.timezone, 'week').until).order('occurred_at', { ascending: false }).order('id').limit(LIMIT),
  ]);
  const project = (r: NonNullable<typeof all.data>[number]) => attentionItem(c, 'Support', 'case', r.id!, `${r.case_number} · ${r.title}`, r.customer_name ?? '', `${base}/cases/${r.id}`, { status: r.status ? CASE_STATUS[r.status] : undefined, dueAt: r.resolution_due_at ?? undefined, occurredAt: r.updated_at ?? undefined, ownerMembershipId: r.assigned_membership_id, ownerName: r.owner_name, overdue: !!r.resolution_due_at && r.resolution_due_at < c.now, urgency: r.priority === 'urgent' ? 'critical' : r.priority === 'high' || (r.resolution_due_at && r.resolution_due_at < c.now) || r.escalated_at ? 'high' : 'normal' });
  d.attention = [...new Map(queues.flatMap(q => checked(q).map(project)).map(i => [i.key, i])).values()];
  d.priorities = checked(mine).map(project); obligations(d, [...checked(dated), ...checked(next)].map(project), c);
  d.obligationTotals = { today: exact(dated), upcoming: exact(next) };
  d.categories.push(...queues.map((q, i) => ({ key: `case-${filters[i].key}`, label: filters[i].label, total: exact(q), href: `${base}/cases?status=active${filters[i].href}${c.query.scope === 'mine' ? `&owner=${c.membershipId}` : ''}` })));
  d.metrics.push({ key: 'cases', label: 'Active Support Cases', value: exact(all), definition: 'Organization total: New, Open and Waiting; excludes Resolved and Closed', href: `${base}/cases?status=active` });
  d.activity = checked(events).map(e => ({ key: `Support:event:${e.id}`, source: 'Support', title: CASE_EVENT[e.kind] ?? 'Case changed', at: e.occurred_at, href: `${base}/cases/${e.case_id}`, recordKey: `Support:case:${e.case_id}` }));
  return d;
}

/**
 * Callbacks due by the end of today (or overdue, in Overdue) that CRM's tasks do not already count:
 * callbacks to a caller nobody has linked to a contact, and, for a business without Tasks (the
 * Dialer alone), every callback. Each obligation is therefore in exactly one source's list and
 * total. Items keep CRM's identity for the task (`CRM:follow-up:{id}`) so they could never be listed
 * twice. A missed call with a callback is no longer awaiting review (`needsFollowUp`), so the call
 * and its callback are not both listed either.
 */
async function readCallbacks(c: ReadContext, d: HomeSourceData) {
  const base = `/organizations/${c.organizationId}`, day = zonedDayRange(c.date, c.timezone);
  const cutoff = c.query.attention === 'all' ? day.endsAt : c.now;
  let query = c.db.from('crm_tasks')
    .select('id, title, due_at, owner_membership_id, customer:contacts!crm_follow_ups_organization_id_customer_id_fkey(name), origin:calls!crm_tasks_callback_call(direction, from_number, to_number)', { count: 'exact' })
    .eq('organization_id', c.organizationId).eq('status', 'open').eq('kind', 'call').not('callback_of_call_id', 'is', null).lt('due_at', cutoff);
  if (c.features.has('follow_ups')) query = query.is('customer_id', null);
  if (c.query.scope === 'mine') query = query.eq('owner_membership_id', c.membershipId);
  const { data, error, count } = await query.order('due_at').order('id').limit(LIMIT);
  if (error || count === null) throw new DomainError('Callback count unavailable.', 'home.count_unavailable');
  const names = data.some(row => row.owner_membership_id) ? await memberDisplayNames(c.db, c.organizationId) : new Map<string, string>();
  for (const row of data) {
    const contact = Array.isArray(row.customer) ? row.customer[0] : row.customer;
    const origin = Array.isArray(row.origin) ? row.origin[0] : row.origin;
    const number = origin ? (origin.direction === 'inbound' ? origin.from_number : origin.to_number) : null;
    const who = contact?.name ?? (number ? `${UNKNOWN_CALLER} · ${formatPhoneForDisplay(number)}` : UNKNOWN_CALLER);
    d.attention.push(attentionItem(c, 'Communications', 'callback', row.id, row.title, `Callback · ${who}`, `${base}/calls?entry=${row.id}`, {
      key: `CRM:follow-up:${row.id}`, dueAt: row.due_at, ownerMembershipId: row.owner_membership_id,
      ownerName: row.owner_membership_id ? names.get(row.owner_membership_id) ?? 'Member' : 'Unassigned',
      overdue: row.due_at < c.now, urgency: row.due_at < c.now ? 'high' : 'normal',
    }));
  }
  d.categories.push({ key: 'callback', label: c.query.attention === 'all' ? 'Callbacks due by today' : 'Overdue callbacks', total: count, href: `${base}/calls` });
}

export async function readCommunications(c: ReadContext): Promise<HomeSourceData> {
  const operationalPeriod = homePeriod(c.date, c.timezone, 'today');
  const d = emptySource('Communications'), base = `/organizations/${c.organizationId}`;
  if (c.capabilities.has('call.place') && ['inbound_calling', 'outbound_calling'].some(f => c.features.has(f))) {
    const [wrap, missed, follow] = await Promise.all([
      listCallPage(c.db, { organizationId: c.organizationId, filter: { needsWrapUp: true, ...(c.query.scope === 'mine' ? { membershipId: c.membershipId } : {}) }, limit: LIMIT }),
      listCallPage(c.db, { organizationId: c.organizationId, filter: { state: 'missed', since: operationalPeriod.since, until: operationalPeriod.until }, limit: LIMIT }),
      c.query.scope === 'organization' && c.query.attention !== 'overdue' ? listCallPage(c.db, { organizationId: c.organizationId, filter: { needsFollowUp: true }, limit: LIMIT }) : null,
    ]);
    if (c.query.attention !== 'overdue') {
      d.attention.push(...wrap.items.map(call => attentionItem(c, 'Communications', 'call-wrap-up', call.id, call.customerName ?? 'Completed call', 'Completed call awaiting outcome', `${base}/calls/${call.id}`, { urgency: 'high', occurredAt: call.startedAt, ownerMembershipId: call.handledBy.some(m => m.membershipId === c.membershipId) ? c.membershipId : null, ownerName: call.handledBy.map(m => m.name).join(', ') || 'Unassigned' })));
      if (wrap.total === undefined) throw new DomainError('Call count unavailable.', 'home.count_unavailable');
      d.categories.push({ key: 'call-wrap-up', label: 'Calls awaiting wrap-up', total: wrap.total, href: `${base}/calls?wrap=1${c.query.scope === 'mine' ? `&member=${c.membershipId}` : ''}` });
    }
    if (follow) {
      if (follow.total === undefined) throw new DomainError('Call count unavailable.', 'home.count_unavailable');
      d.attention.push(...follow.items.map(call => attentionItem(c, 'Communications', 'missed-call', call.id, call.customerName ?? 'Missed inbound call', 'Missed call awaiting a recorded outcome', `${base}/calls/${call.id}`, { urgency: 'high', occurredAt: call.startedAt })));
      d.categories.push({ key: 'missed-call', label: 'Missed calls awaiting outcome', total: follow.total, href: `${base}/calls?followup=1` });
    }
    if (missed) {
      if (missed.total === undefined) throw new DomainError('Call count unavailable.', 'home.count_unavailable');
      d.metrics.push({ key: 'missed', label: 'Missed inbound calls', value: missed.total, definition: 'Inbound no-answer, busy or failed · today', href: `${base}/calls?state=missed&from=${operationalPeriod.from}&to=${operationalPeriod.to}` });
    }
    if (missed) d.activity.push(...missed.items.map(call => ({ key: `Communications:call:${call.id}`, source: 'Communications' as const, title: 'Missed inbound call', at: call.startedAt, href: `${base}/calls/${call.id}`, recordKey: `Communications:call:${call.id}` })));
    await readCallbacks(c, d);
  }
  if (c.capabilities.has('message.send') && ['inbound_sms', 'outbound_sms', 'sending'].some(f => c.features.has(f))) {
    const [unread, mine, waiting, unassigned] = await Promise.all([
      listInbox(c.db, { organizationId: c.organizationId, membershipId: c.membershipId, filter: { view: c.query.scope === 'mine' ? 'mine' : 'unread' }, limit: LIMIT }),
      listInbox(c.db, { organizationId: c.organizationId, membershipId: c.membershipId, filter: { view: 'mine', status: 'open' }, limit: 3 }),
      listInbox(c.db, { organizationId: c.organizationId, membershipId: c.membershipId, filter: { status: 'open', ...(c.query.scope === 'mine' ? { view: 'mine' as const } : {}) }, limit: LIMIT }),
      c.query.scope === 'organization' ? listInbox(c.db, { organizationId: c.organizationId, filter: { view: 'unassigned' }, limit: LIMIT }) : null,
    ]);
    if ([unread, mine, waiting, ...(unassigned ? [unassigned] : [])].some(r => r.total === undefined)) throw new DomainError('Inbox count unavailable.', 'home.count_unavailable');
    const project = (r: typeof unread.items[number]) => attentionItem(c, 'Communications', 'conversation', r.id, r.subject ?? r.title, `${channelLabel(r.channel)}${r.unread ? ' · Unread' : ''}`, `${base}/comms/inbox/${r.id}`, { status: CONVERSATION_STATUS[r.status], occurredAt: r.lastActivityAt, ownerMembershipId: r.assignee?.membershipId, ownerName: r.assignee?.name });
    if (c.query.attention === 'all') {
      d.attention.push(...[...new Map([...unread.items, ...waiting.items, ...(unassigned?.items ?? [])].map(r => [r.id,r])).values()].map(project));
      d.categories.push({ key: 'conversation', label: c.query.scope === 'mine' ? 'My active conversations' : 'Unread active conversations', total: unread.total!, href: `${base}/comms/inbox?view=${c.query.scope === 'mine' ? 'mine' : 'unread'}` }, { key: 'conversation-open', label: 'Conversations awaiting response', total: waiting.total!, href: `${base}/comms/inbox?status=open${c.query.scope === 'mine' ? '&view=mine' : ''}` });
      if (unassigned) d.categories.push({ key: 'conversation-unassigned', label: 'Unassigned conversations', total: unassigned.total!, href: `${base}/comms/inbox?view=unassigned` });
    }
    d.priorities = mine.items.map(project);
    const overview = c.query.scope === 'mine' ? await listInbox(c.db, { organizationId: c.organizationId, membershipId: c.membershipId, filter: { view: 'unread' }, limit: 1 }) : unread;
    if (overview.total === undefined) throw new DomainError('Inbox overview count unavailable.', 'home.count_unavailable');
    d.metrics.push({ key: 'inbox', label: 'Unread conversations', value: overview.total, definition: 'Unread active conversations for you across the organization', href: `${base}/comms/inbox?view=unread` });
  }
  return d;
}

export async function readMarketingHome(c: ReadContext): Promise<HomeSourceData> {
  const d = emptySource('Marketing'), base = `/organizations/${c.organizationId}/marketing`;
  const [queue, acquired, recent, setup] = await Promise.all([
    c.db.from('marketing_inquiries').select('id,form_name_at_capture,campaign_name_at_capture,status,occurred_at', { count: 'exact' }).eq('organization_id', c.organizationId).in('status', ['new', 'in_review']).order('occurred_at').order('id').limit(LIMIT),
    c.db.from('marketing_inquiries').select('id', { count: 'exact', head: true }).eq('organization_id', c.organizationId).gte('occurred_at', c.period.since).lt('occurred_at', c.period.until),
    c.db.from('marketing_inquiries').select('id,form_name_at_capture,occurred_at').eq('organization_id', c.organizationId).gte('occurred_at', homePeriod(c.date, c.timezone, 'week').since).lt('occurred_at', homePeriod(c.date, c.timezone, 'week').until).order('occurred_at', { ascending: false }).order('id').limit(LIMIT),
    c.db.from('marketing_campaigns').select('id,name,created_at,owner_membership_id,forms:marketing_campaign_forms!marketing_campaign_forms_organization_id_campaign_id_fkey(form_id)', { count: 'exact' }).eq('organization_id', c.organizationId).neq('status', 'archived').in('objective', ['lead_generation', 'engagement']).is('forms', null).order('created_at', { ascending: false }).order('id').limit(LIMIT),
  ]);
  const rows = checked(queue);
  d.metrics.push({ key: 'inquiries', label: 'Inquiries awaiting review', value: exact(queue), definition: 'New and In review acquisition inquiries · current', href: `/organizations/${c.organizationId}/crm/leads?status=waiting` });
  d.performance.push({ key: 'acquired', label: 'Acquisition inquiries received', value: exact(acquired), definition: 'Inquiries captured during the selected period · not Customers', href: `${base}/performance?from=${c.period.from}&to=${shiftDate(c.period.to, -1)}` });
  if (c.query.scope === 'organization' && c.query.attention === 'all') {
    d.attention = rows.map(r => attentionItem(c, 'Marketing', 'inquiry', r.id, r.form_name_at_capture, r.campaign_name_at_capture ?? 'No campaign', `/organizations/${c.organizationId}/crm/leads/${r.id}`, { kind: 'review', status: INQUIRY_STATUS[r.status], occurredAt: r.occurred_at }));
    d.categories.push({ key: 'inquiry', label: 'Inquiries awaiting review', total: exact(queue), href: `/organizations/${c.organizationId}/crm/leads?status=waiting` });
    d.attention.push(...checked(setup).map(r => attentionItem(c, 'Marketing', 'campaign', r.id, r.name, 'Acquisition campaign has no Form source associated', `${base}/campaigns/${r.id}`, { kind: 'problem', occurredAt: r.created_at, ownerMembershipId: r.owner_membership_id })));
    d.categories.push({ key: 'campaign-setup', label: 'Campaigns needing source setup', total: exact(setup), href: `${base}/campaigns?attention=setup` });
  }
  d.activity = checked(recent).map(r => ({ key: `Marketing:inquiry:${r.id}`, source: 'Marketing', title: `Inquiry received · ${r.form_name_at_capture}`, at: r.occurred_at, href: `/organizations/${c.organizationId}/crm/leads/${r.id}`, recordKey: `Marketing:inquiry:${r.id}` }));
  return d;
}

export async function readFinanceHome(c: ReadContext): Promise<HomeSourceData> {
  const d = emptySource('Finance'), base = `/organizations/${c.organizationId}/finance`;
  const [overdue, summary, financials] = await Promise.all([
    readFinanceInvoices(c.db, c.organizationId, { status: 'overdue', limit: LIMIT }),
    readFinanceSummary(c.db, c.organizationId, c.period.from, c.period.to),
    readFinancialTotals(c.db, c.organizationId, c.period.from, c.period.to),
  ]);
  d.metrics.push({ key: 'overdue-invoices', label: 'Overdue invoices', value: overdue.total, definition: 'Unsettled invoices past an explicit due instant · current', href: `${base}/invoices?status=overdue` });
  if (c.query.scope === 'organization') {
    d.attention = overdue.rows.map(r => attentionItem(c, 'Finance', 'invoice', r.id, `Invoice #${r.number}`, `${r.billedTo} · ${r.outstandingMinor === null ? 'Amount unavailable' : formatMoney(r.outstandingMinor, r.currency)}`, `${base}/invoices?invoice=${r.id}`, { urgency: 'high', overdue: true, dueAt: r.dueAt ?? undefined }));
    d.categories.push({ key: 'invoice', label: 'Overdue invoices', total: overdue.total, href: `${base}/invoices?status=overdue` });
  }
  for (const [name, rows, definition, href] of [
    ['Payments recorded', summary.received, 'Payments recorded in this period', `${base}/payments?from=${c.period.from}&to=${c.period.to}`],
    ['Outstanding invoices', summary.outstanding, 'Unpaid now, whatever the period', `${base}/invoices?status=outstanding`],
  ] as const) for (const r of rows) d.performance.push({ key: `${name}:${r.currency}`, label: `${name} · ${r.currency}`, value: formatMoney(Number(r.amount), r.currency), definition, href });
  for (const currency of new Set(summary.trend.map(r => r.currency))) d.trends.push({ currency, points: summary.trend.filter(r => r.currency === currency).map(r => ({ day: r.day, amountMinor: Number(r.amount) })) });
  for (const row of financials) for (const [label, amount] of [['Invoiced', row.invoicedMinor], ['Incurred Work costs', row.incurredMinor]] as const) if (amount !== null) d.performance.push({ key: `${label}:${row.currency}`, label: `${label} · ${row.currency}`, value: formatMoney(amount, row.currency), definition: label === 'Invoiced' ? 'Invoices issued in this period' : 'Work costs recorded in this period', href: label === 'Invoiced' ? `${base}/invoices?from=${c.period.from}&to=${c.period.to}` : base });
  return d;
}

export async function readAutomationHome(c: ReadContext): Promise<HomeSourceData> {
  const operationalPeriod = homePeriod(c.date, c.timezone, 'today');
  const d = emptySource('Automations'), base = `/organizations/${c.organizationId}/automations`;
  const deliveries = (state: 'failed' | 'uncertain') => c.db.from('message_deliveries').select('id,rule_name,channel,state,queued_at', { count: 'exact' }).eq('organization_id', c.organizationId).eq('state', state).gte('queued_at', operationalPeriod.since).lt('queued_at', operationalPeriod.until).order('queued_at', { ascending: false }).order('id').limit(LIMIT);
  const [runs, failedDeliveries, uncertainDeliveries, rules] = await Promise.all([
    c.db.from('automation_runs').select('id,rule_name,occurred_at', { count: 'exact' }).eq('organization_id', c.organizationId).eq('outcome', 'failed').gte('occurred_at', operationalPeriod.since).lt('occurred_at', operationalPeriod.until).order('occurred_at', { ascending: false }).order('id').limit(LIMIT),
    deliveries('failed'), deliveries('uncertain'),
    c.db.from('automation_rules').select('id,name,created_at,actions:automation_actions!automation_actions_rule_same_org(id)', { count: 'exact' }).eq('organization_id', c.organizationId).eq('enabled', true).is('actions', null).order('created_at', { ascending: false }).order('id').limit(LIMIT),
  ]);
  const runRows = checked(runs), messageRows = [...checked(failedDeliveries), ...checked(uncertainDeliveries)];
  d.metrics.push({ key: 'failed-runs', label: 'Failed Automation runs', value: exact(runs), definition: 'Execution outcome Failed · today · separate from deliveries', href: `${base}/runs?outcome=failed&when=all&from=${operationalPeriod.from}&to=${operationalPeriod.to}` });
  if (c.query.scope === 'organization' && c.query.attention !== 'overdue') {
    d.attention = [...runRows.map(r => attentionItem(c, 'Automations', 'run', r.id, r.rule_name, 'Rule failed', `${base}/runs?run=${r.id}`, { kind: 'problem', urgency: 'high', occurredAt: r.occurred_at })), ...messageRows.map(r => attentionItem(c, 'Automations', 'delivery', r.id, r.rule_name, `${channelLabel(r.channel)} ${r.state === 'uncertain' ? 'not confirmed' : 'not delivered'}`, `${base}/runs?delivery=${r.id}`, { kind: 'problem', urgency: 'high', occurredAt: r.queued_at }))];
    d.categories.push({ key: 'run', label: 'Failed runs', total: exact(runs), href: `${base}/runs?outcome=failed&when=all&from=${operationalPeriod.from}&to=${operationalPeriod.to}` });
    for (const [state, rows] of [['failed', failedDeliveries], ['uncertain', uncertainDeliveries]] as const) d.categories.push({ key: state === 'failed' ? 'delivery' : 'uncertain-delivery', label: state === 'failed' ? 'Messages not delivered' : 'Deliveries not confirmed', total: exact(rows), href: `${base}/runs?state=${state}&when=all&from=${operationalPeriod.from}&to=${operationalPeriod.to}&stream=deliveries` });
  }
  d.activity = [...runRows.map(r => ({ key: `Automations:run:${r.id}`, source: 'Automations' as const, title: `Rule failed · ${r.rule_name}`, at: r.occurred_at, href: `${base}/runs?run=${r.id}`, recordKey: `Automations:run:${r.id}` })), ...messageRows.map(r => ({ key: `Automations:delivery:${r.id}`, source: 'Automations' as const, title: `${r.state === 'uncertain' ? 'Delivery not confirmed' : 'Not delivered'} · ${r.rule_name}`, at: r.queued_at, href: `${base}/runs?delivery=${r.id}`, recordKey: `Automations:delivery:${r.id}` }))];
  if (exact(runs) || exact(failedDeliveries) || exact(uncertainDeliveries)) d.health.push({ key: 'automation-failures', source: 'Automations', state: 'Rules or messages failed today', detail: `${exact(runs)} rules failed · ${exact(failedDeliveries)} messages not delivered · ${exact(uncertainDeliveries)} not confirmed`, href: `${base}/runs`, warning: true });
  if (exact(rules)) {
    d.health.push({ key: 'rule-readiness', source: 'Automations', state: 'Rules with no action', detail: `${exact(rules)} switched-on rules do nothing yet`, href: `${base}/workflows?health=attention`, warning: true });
    if (c.query.scope === 'organization' && c.query.attention === 'all') d.attention.push(...checked(rules).map(r => attentionItem(c, 'Automations', 'rule', r.id, r.name, 'Switched on, but has no action', `${base}/workflows/${r.id}`, { kind: 'problem', occurredAt: r.created_at })));
  }
  return d;
}

/** With nothing switched on, the step that is missing: an agent to create, or one to switch on for a channel. */
export function aiFirstStep(organizationId: string, agents: number): HomeSourceData['health'][number] {
  const base = `/organizations/${organizationId}/ai`;
  return agents
    ? { key: 'deployments-empty', source: 'AI', state: 'No agent is answering', detail: 'Switch an agent on for a channel to start.', href: `${base}/deployments`, warning: false }
    : { key: 'agents-empty', source: 'AI', state: 'No agents yet', detail: 'Create an agent, then switch it on for a channel.', href: `${base}/agents?create=1`, warning: false };
}

export async function readAiHome(c: ReadContext): Promise<HomeSourceData> {
  const operationalPeriod = homePeriod(c.date, c.timezone, 'today');
  const d = emptySource('AI'), base = `/organizations/${c.organizationId}/ai`;
  // agent_runs RLS is actor-private. Only the signed-in actor's pending approvals are projected.
  const [runs, approvals] = await Promise.all([
    c.db.from('agent_runs').select('id,occurred_at,outcome', { count: 'exact' }).eq('organization_id', c.organizationId).gte('occurred_at', operationalPeriod.since).lt('occurred_at', operationalPeriod.until).eq('outcome', 'failed').order('occurred_at', { ascending: false }).order('id').limit(LIMIT),
    c.db.from('agent_runs').select('id,occurred_at', { count: 'exact' }).eq('organization_id', c.organizationId).eq('action_outcome', 'pending').order('occurred_at', { ascending: false }).order('id').limit(LIMIT),
  ]);
  const failed = checked(runs);
  const pending = checked(approvals);
  if (c.query.attention === 'all') {
    d.attention = pending.map(r => attentionItem(c, 'AI', 'approval', r.id, 'My pending Agent approval', 'Review in the global Agent rail', `${base}/activity`, { kind: 'review', occurredAt: r.occurred_at, ownerMembershipId: c.membershipId, ownerName: 'You' }));
    d.priorities = d.attention; d.categories.push({ key: 'approval', label: 'My pending Agent approvals', total: exact(approvals), href: `${base}/activity` });
  }
  if (c.query.attention !== 'overdue') {
    d.attention.push(...failed.map(r => attentionItem(c, 'AI', 'interaction', r.id, 'My failed Agent interaction', 'Inspect in Agent activity; no private prompt or response is shared.', `${base}/activity?outcome=failed`, { kind: 'problem', urgency: 'high', occurredAt: r.occurred_at, ownerMembershipId: c.membershipId, ownerName: 'You' })));
    d.categories.push({ key: 'interaction', label: 'My failed Agent interactions', total: exact(runs), href: `${base}/activity?outcome=failed` });
  }
  if (c.query.scope === 'organization' && c.query.attention !== 'overdue' && c.capabilities.has('message.send')) {
    const handoffs = await c.db.from('communication_threads').select('id,updated_at', { count: 'exact' }).eq('organization_id', c.organizationId).eq('state', 'handoff_requested').order('updated_at', { ascending: false }).order('id').limit(LIMIT);
    d.attention.push(...checked(handoffs).map(r => attentionItem(c, 'AI', 'handoff', r.id, 'Website conversation needs a human', 'Requested handoff · transcript stays in Communications', `/organizations/${c.organizationId}/comms/inbox/website?thread=${r.id}`, { urgency: 'high', occurredAt: r.updated_at })));
    d.categories.push({ key: 'handoff', label: 'Website handoffs requested', total: exact(handoffs), href: `/organizations/${c.organizationId}/comms/inbox/website` });
  }
  if (!c.capabilities.has('organization.manage')) return d;
  const deployments = await c.db.from('ai_assistant_deployments').select('id,assistant_id,surface,version_id,enabled,display_name,updated_at', { count: 'exact' }).eq('organization_id', c.organizationId).eq('enabled', true).order('updated_at', { ascending: false }).order('id').limit(LIMIT);
  const ds = checked(deployments);
  // The first steps live on Agents and Where agents answer, so they are named only to someone those pages admit.
  if (!ds.length && configTargetOffered(configTarget('ai-agents'), { featureAvailability: c.features, capabilities: c.capabilities as ReadonlySet<Capability> })) {
    // Which first step is missing decides the card's action: an agent to create, or one to switch on.
    d.health.push(aiFirstStep(c.organizationId, exact(await c.db.from('ai_assistants').select('id', { count: 'exact', head: true }).eq('organization_id', c.organizationId))));
  }
  const states = ds.length ? checked(await c.db.from('ai_assistants').select('id,status').eq('organization_id', c.organizationId).in('id', ds.map(r => r.assistant_id))) : [];
  for (const dep of ds) {
    const readiness = deploymentReadiness(dep, states.find(a => a.id === dep.assistant_id), c.assistantEntitled, !!process.env.ASSISTANT_API_URL && (dep.surface !== 'website_chat' || !!process.env.PUBLIC_CHAT_API_SECRET));
    d.health.push({ key: `deployment:${dep.id}`, source: 'AI', state: AGENT_STATE[readiness.state] ?? readiness.state, detail: `${dep.display_name || dep.surface} · ${readiness.reason}`, href: `${base}/agents/${dep.assistant_id}?section=channels`, warning: readiness.state !== 'Enabled' });
    if (readiness.state !== 'Enabled' && c.query.scope === 'organization' && c.query.attention !== 'overdue') d.attention.push(attentionItem(c, 'AI', 'deployment', dep.id, dep.display_name || dep.surface, readiness.reason, `${base}/agents/${dep.assistant_id}?section=channels`, { kind: 'problem', status: AGENT_STATE[readiness.state] ?? readiness.state, urgency: 'high', occurredAt: dep.updated_at }));
  }
  if (exact(deployments) > ds.length) d.health.push({ key: 'deployments-more', source: 'AI', state: 'More agents than shown', detail: `${ds.length} of ${exact(deployments)} switched-on channels shown`, href: `${base}/agents`, warning: false });
  return d;
}

export async function readStudioHome(c: ReadContext): Promise<HomeSourceData> {
  const d = emptySource('Studio'), base = `/organizations/${c.organizationId}/studio`;
  const summary = HomeStudioSummarySchema.parse(checked(await c.db.rpc('home_studio_summary', { p_organization_id: c.organizationId })));
  const revisions = summary.working, live = summary.published;
  // A draft still being edited is Studio's own work in progress, not something Home asks anyone to act on.
  // Only a website revision submitted for publication review is a decision waiting for someone.
  if (c.query.scope === 'organization' && c.query.attention === 'all') {
    const inReview = revisions.filter(r => r.status === 'in_review');
    d.attention = inReview.map(r => attentionItem(c, 'Studio', 'website-revision', r.id, r.client ? `${r.client}: website version ${r.revision_number}` : `Website version ${r.revision_number}`, 'Publication awaiting review', r.client ? `${base}/website?site=${r.site_id}` : `${base}/website`, { kind: 'review', status: 'In review', occurredAt: r.created_at }));
    d.attention.push(...summary.changes.map(r => attentionItem(c, 'Studio', 'website-changes', r.id, `${r.client ?? r.name ?? 'Someone'} asked for website changes`, 'Private preview answered', r.client ? `${base}/website?site=${r.site_id}` : `${base}/website`, { kind: 'review', status: 'Changes asked for', occurredAt: r.responded_at })));
    // The preview is bounded; the count is exact only when it holds every unpublished revision.
    if (summary.workingTotal <= revisions.length) d.categories.push({ key: 'website-revision', label: inReview.length === 1 ? 'Website version awaiting review' : 'Website versions awaiting review', total: inReview.length, href: `${base}/website` });
  }
  d.health.push({ key: 'website', source: 'Studio', state: live.length ? 'Website published' : 'No published website', detail: revisions.some(r => !r.client) ? live.length ? 'Unpublished changes are waiting.' : 'A version is waiting; nothing is published yet.' : live.length ? 'Up to date.' : 'Nothing published yet.', href: `${base}/website`, warning: !live.length });
  d.activity = live.filter(r => r.published_at && r.published_at >= homePeriod(c.date, c.timezone, 'week').since && r.published_at < homePeriod(c.date, c.timezone, 'week').until).map(r => ({ key: `Studio:published:${r.id}`, source: 'Studio', title: `Website version ${r.revision_number} published`, at: r.published_at!, href: `${base}/website`, recordKey: `Studio:website-revision:${r.id}` }));
  return d;
}

/** Connected accounts whose sign-in stopped working. Status only: no credential and no provider detail. */
export async function readConnectionProblems(c: ReadContext): Promise<HomeSourceData> {
  const d = emptySource('Settings');
  if (c.query.scope !== 'organization' || c.query.attention === 'overdue') return d;
  const broken = (await listConnections(c.db, { organizationId: c.organizationId })).filter(connection => connection.status === 'needs_attention');
  if (!broken.length) return d;
  const connectors = new Map((await listConnectors(c.db)).map(connector => [connector.key, connector]));
  const manage = settingsScopeHref('connections', c.organizationId);
  d.attention = broken.map(connection => {
    const connector = connectors.get(connection.connectorKey);
    const href = connector?.connectionMethod === 'mcp' ? `/organizations/${c.organizationId}/settings/mcp` : `${manage}/${connection.id}`;
    return attentionItem(c, 'Settings', 'connection', connection.id, `Reconnect ${connection.accountLabel ?? connector?.name ?? 'an account'}`, `${connector?.name ?? 'Connected account'} stopped working`, href, { kind: 'problem', urgency: 'high' });
  });
  d.categories.push({ key: 'connection', label: broken.length === 1 ? 'Connection to fix' : 'Connections to fix', total: broken.length, href: manage });
  return d;
}
