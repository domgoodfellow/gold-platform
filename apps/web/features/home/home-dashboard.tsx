'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState, useSyncExternalStore, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Activity, CalendarClock, ChevronDown, Circle, CircleAlert, Eye, ListTodo, RefreshCw, Settings2, TrendingUp, type LucideIcon } from 'lucide-react';
import { QuickActions, useHomeCommands } from './command-center';
import { ViewNav } from '@/components/navigation/view-nav';
import { PageHeader } from '@/components/headers/page-header';
import { MetricTile, OperationalPanel, CompactEmptyState, StatePill } from '@/components/operational/primitives';
import { AppPage } from '@/components/layout/app-page';
import { Button } from '@/components/controls/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Chart } from '@/components/charts/charts';
import { CustomizeDashboardButton, DashboardEditingProvider, DashboardLayoutGrid, type DashboardWidgetContent } from '@/components/dashboard/dashboard-layout';
import { defaultLayout, normalizeLayout, type DashboardLayout, type WidgetDefinition } from '@/lib/dashboard-layout';
import { paymentsTrendCharts } from '@/lib/application/finance/dashboard-charts';
import { homePresentation } from '@/lib/application/home/presentation';
import { useWorkspaceRail } from '@/components/panels/workspace-right-rail';
import { cx, FOCUS_RING } from '@/components/class-names';
import { DismissButton, useDismissal } from '@/components/feedback/dismissible';
import type { HomeAttentionItem, HomeAttentionKind, HomeData, HomeObligation, HomeQuery, HomeSourceData } from '@/lib/application/home/contracts';
import { businessAreaSummaries } from '@/lib/application/home/business-area-summaries';
import { useLocationNavigation } from '@/components/navigation/workspace-crumbs';
import { useNavigationLayout } from '@/features/shell/org-shell';
import { areaWidgetDefinition, areaWidgetId, BusinessAreaCard } from './business-area-card';
export type { HomeData } from '@/lib/application/home/contracts';

function timestamp(value: string, timezone: string, timeOnly = false) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, ...(timeOnly ? {} : { month: 'short', day: 'numeric' }), hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}
/** The shape and word tell the kinds apart, so nothing depends on colour. */
const KIND: Record<HomeAttentionKind, { icon: LucideIcon; label: string; className: string }> = {
  problem: { icon: CircleAlert, label: 'Problem', className: 'text-warning' },
  review: { icon: Eye, label: 'Review', className: 'text-accent-text' },
  task: { icon: Circle, label: 'Task', className: 'text-muted' },
};
/**
 * One row per record: what it is, where it comes from, its own status, any deadline and who holds it.
 * The title is the row's only control; the whole row is its target, so nothing is nested inside it.
 */
export function AttentionList({ rows, timezone, agent }: { rows: HomeAttentionItem[]; timezone: string; agent: () => void }) {
  return <ul aria-label="Attention items" className="divide-y divide-border">{rows.map(row => {
    const kind = KIND[row.kind];
    const flag = row.overdue ? 'Overdue' : row.urgency === 'critical' ? 'Urgent' : row.urgency === 'high' ? 'High' : null;
    const deadline = row.dueAt ? `${row.source === 'Work' ? 'Starts' : 'Due'} ${timestamp(row.dueAt, timezone)}` : null;
    const target = 'break-words text-left text-sm font-medium after:absolute after:inset-0 after:content-[""] hover:underline';
    return <li key={row.key} data-attention-kind={row.kind} className="relative flex items-start gap-3 py-2.5 hover:bg-hover">
      <kind.icon role="img" aria-label={kind.label} className={cx('mt-0.5 size-4 shrink-0', kind.className)} />
      {/* Status and deadline sit on the right, and drop beneath the title when the row is too narrow for both. */}
      <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="min-w-[min(100%,14rem)] flex-1">
          {row.source === 'AI' && row.category === 'approval'
            ? <button type="button" onClick={agent} className={cx(target, 'rounded', FOCUS_RING)}>Review {row.title} in Agent</button>
            : <Link aria-label={`Open ${row.title}`} href={row.destination.href} className={cx(target, 'rounded', FOCUS_RING)}>{row.title}</Link>}
          <p className="mt-0.5 break-words text-xs text-muted">{[row.source, row.description, row.ownerName].filter(Boolean).join(' · ')}</p>
        </div>
        {row.status || flag || deadline ? <div className="ml-auto flex max-w-full flex-col items-end gap-1 text-right">
          {row.status || flag ? <span className="flex flex-wrap justify-end gap-1.5">{row.status ? <StatePill>{row.status}</StatePill> : null}{flag ? <StatePill tone={flag === 'Urgent' ? 'danger' : 'warning'}>{flag}</StatePill> : null}</span> : null}
          {deadline ? <time dateTime={row.dueAt} className="text-xs tabular-nums text-muted">{deadline}</time> : null}
        </div> : null}
      </div>
    </li>;
  })}</ul>;
}
function Obligations({ rows, timezone, empty }: { rows: HomeObligation[]; timezone: string; empty: string }) {
  return rows.length ? <ul className="divide-y divide-border">{rows.map(row => <li key={row.key}><Link href={row.href} data-home-record={row.key} className={cx('flex flex-wrap items-start gap-3 py-3 hover:bg-hover', FOCUS_RING)}>
    <time className="w-28 shrink-0 text-xs tabular-nums text-muted" dateTime={row.at}>{row.allDay ? 'All day' : row.continuing ? `Continues from ${timestamp(row.at, timezone)}` : timestamp(row.at, timezone)}</time>
    <div className="min-w-0 flex-1"><p className="break-words text-sm font-medium">{row.title}</p><p className="mt-1 break-words text-xs text-muted">{row.source} - {row.context}</p>{row.endsAt ? <p className="mt-1 text-xs text-muted">Ends {timestamp(row.endsAt, timezone)}</p> : null}<p className="mt-1 text-xs text-muted">{row.owner}</p></div>
  </Link></li>)}</ul> : <CompactEmptyState>{empty}</CompactEmptyState>;
}
function PaymentTrend({ trends, period }: { trends: HomeSourceData['trends']; period: string }) {
  const [currency, setCurrency] = useState('');
  const variants = paymentsTrendCharts(trends.flatMap(trend => trend.points.map(point => ({ day: point.day, currency: trend.currency, amount: String(point.amountMinor) }))), period);
  const selected = variants.find(variant => variant.key === currency) ?? variants[0];
  return selected && selected.data.categories.length > 1 ? <div className="mt-4 border-t border-border pt-4"><Chart title="Payments recorded" data={selected.data} variants={variants} variant={selected.key} onVariantChange={setCurrency} height="compact"/></div> : null;
}
const subscribePreferences = (callback: () => void) => { window.addEventListener('storage', callback); window.addEventListener('home-preferences', callback); return () => { window.removeEventListener('storage', callback); window.removeEventListener('home-preferences', callback); }; };
function usePreferences(key: string) {
  const [error, setError] = useState('');
  const raw = useSyncExternalStore(subscribePreferences, () => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } }, () => '');
  const hidden: string[] = (() => { try { const parsed: unknown = JSON.parse(raw); return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string' && ['performance', 'activity'].includes(v)) : []; } catch { return []; } })();
  const toggle = (panel: string) => { try { localStorage.setItem(key, JSON.stringify(hidden.includes(panel) ? hidden.filter(v => v !== panel) : [...hidden, panel])); window.dispatchEvent(new Event('home-preferences')); setError(''); } catch { setError('Home preferences could not be saved in this browser. Your saved layout is unchanged.'); } };
  return { hidden, toggle, error };
}
/**
 * The organization Dashboard's arrangement (continuous layout, ADR-064), kept in this browser like
 * Home's other preferences: no new storage. Before anyone arranges it here, panels hidden through
 * Home's Customize stay hidden. Reset stores the default, so it is not seeded again.
 */
type StoredArrangement = { layout: DashboardLayout; revision: number; customized: boolean };
function useArrangement(key: string, registry: readonly WidgetDefinition[], legacyHidden: readonly string[]) {
  const raw = useSyncExternalStore(subscribePreferences, () => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } }, () => '');
  const saved = useMemo((): StoredArrangement => {
    try {
      const parsed = JSON.parse(raw) as Partial<StoredArrangement>;
      if (parsed && typeof parsed.revision === 'number') return { layout: normalizeLayout(registry, parsed.layout), revision: parsed.revision, customized: parsed.customized === true };
    } catch { /* nothing stored, or unreadable: the default below */ }
    const base = defaultLayout(registry);
    return { layout: { ...base, widgets: base.widgets.map(widget => legacyHidden.includes(widget.id) ? { ...widget, hidden: true } : widget) }, revision: 0, customized: false };
  }, [raw, registry, legacyHidden]);
  const write = (value: StoredArrangement): { error?: string } => {
    try { localStorage.setItem(key, JSON.stringify(value)); window.dispatchEvent(new Event('home-preferences')); return {}; }
    catch { return { error: 'The dashboard layout could not be saved in this browser. Your saved layout is unchanged.' }; }
  };
  const onSave = async (layout: DashboardLayout, expected: number) => {
    if (expected !== saved.revision) return { error: 'The dashboard layout changed in another tab. Reload to see it.', conflict: true };
    const result = write({ layout, revision: expected + 1, customized: true });
    return result.error ? { error: result.error } : { revision: expected + 1 };
  };
  const onReset = async () => write({ layout: defaultLayout(registry), revision: saved.revision + 1, customized: false });
  return { saved, onSave, onReset };
}

/**
 * Choosing which of two panels Home shows is a small, passing choice tied to one control, so it is a
 * popover anchored to Customize rather than a full-height drawer. Each change applies at once and is
 * saved in this browser; Escape or clicking away closes it and returns focus to Customize.
 */
export function CustomizeHome({ hidden, toggle, available = ['performance', 'activity'], page = 'Home' }: { hidden: string[]; toggle: (panel: string) => void; available?: string[]; page?: string }) {
  return <Popover><PopoverTrigger asChild><Button tone="secondary" size="small"><Settings2 aria-hidden className="size-4" />Customize</Button></PopoverTrigger>
    <PopoverContent align="end" aria-labelledby="customize-home-title" className="grid gap-3">
      <div><h2 id="customize-home-title" className="text-sm font-semibold">Customize {page}</h2><p className="mt-1 text-xs text-muted">Saved in this browser.</p></div>
      <fieldset className="grid gap-2"><legend className="sr-only">Panels shown on {page}</legend>{[['performance', 'Business performance'], ['activity', 'Recent activity']].filter(([key]) => available.includes(key)).map(([key, label]) => <label key={key} className="flex min-h-11 items-center gap-3 rounded border border-border px-3 text-sm"><input type="checkbox" checked={!hidden.includes(key)} onChange={() => toggle(key)} />{label}</label>)}</fieldset>
    </PopoverContent></Popover>;
}

const attentionFilters: { label: string; scope: HomeQuery['scope']; attention: HomeQuery['attention'] }[] = [
  { label: 'All', scope: 'organization', attention: 'all' }, { label: 'Mine', scope: 'mine', attention: 'all' },
  { label: 'Urgent', scope: 'organization', attention: 'urgent' }, { label: 'Overdue', scope: 'organization', attention: 'overdue' },
];
const LEADING_WIDGETS = [
  { id: 'attention', label: 'Needs attention', spans: [12], defaultSpan: 12, heights: ['standard'], defaultHeight: 'standard', hideable: false, fullOnTablet: true },
  { id: 'priorities', label: 'My priorities', spans: [12], defaultSpan: 12, heights: ['standard'], defaultHeight: 'standard', hideable: false },
] as const satisfies readonly WidgetDefinition[];
const TRAILING_WIDGETS = [
  { id: 'obligations', label: 'Today and upcoming', spans: [6,12], defaultSpan: 6, heights: ['standard'], defaultHeight: 'standard', hideable: false },
  { id: 'performance', label: 'Business performance', spans: [6,12], defaultSpan: 6, heights: ['standard'], defaultHeight: 'standard', hideable: true },
  { id: 'activity', label: 'Recent activity', spans: [6,12], defaultSpan: 6, heights: ['standard'], defaultHeight: 'standard', hideable: true },
] as const satisfies readonly WidgetDefinition[];
const subscribeTimezone = () => () => {};
// Overview figures that read "now" whatever the period; the rest of performance follows the period control.
const ignoresPeriod = (key: string) => key === 'customers' || key.startsWith('Outstanding invoices');

export function HomeDashboard({ data }: { data: HomeData }) {
  const router = useRouter(), [refreshing, refresh] = useTransition(), [expanded, setExpanded] = useState(false);
  const { toggleAgent } = useWorkspaceRail();
  const commands = useHomeCommands(), publish = commands?.publish;
  useEffect(() => { publish?.(data); }, [data, publish]);
  const browserTimezone = useSyncExternalStore(subscribeTimezone, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => data.timezone);
  const preferences = usePreferences(`gildops:home:v1:${data.organizationId}:${data.membershipId}`);
  const { sources, attention, mine, today, upcoming, activity, categories, performance, upcomingLabel, boundedChecks } = homePresentation(data);
  // In the continuous layout this page is the organization Dashboard: one card per workspace, between
  // what needs attention and what is due, built from the reads above and the sidebar's own projection.
  const continuous = useNavigationLayout() === 'continuous';
  const page = continuous ? 'Dashboard' : 'Home';
  const shell = useLocationNavigation();
  const areas = useMemo(() => continuous ? businessAreaSummaries(data, shell?.sections ?? []) : [], [continuous, data, shell?.sections]);
  const registry = useMemo(() => [...LEADING_WIDGETS, ...areas.map(areaWidgetDefinition), ...TRAILING_WIDGETS], [areas]);
  const homeLayout = useMemo(() => ({ layout: defaultLayout(registry), revision: 0, customized: false }), [registry]);
  // The organization Dashboard is arranged with the shared grid's own editor; Home keeps its panel popover.
  const arrangement = useArrangement(`gildops:home:layout:v1:${data.organizationId}:${data.membershipId}`, registry, preferences.hidden);
  const hiddenCards = new Set(continuous ? arrangement.saved.layout.widgets.filter(widget => widget.hidden).map(widget => widget.id) : []);
  const unavailable = data.results.filter(result => result.state === 'unavailable');
  // Closable until a different set of sources fails to load.
  const outage = useDismissal(`home-unavailable:${data.organizationId}`, unavailable.map(result => result.source).sort().join(','));
  const href = (change: Partial<HomeQuery>) => `/organizations/${data.organizationId}/home?${new URLSearchParams({ ...data.query, ...change })}`;
  const hour = Number(new Intl.DateTimeFormat('en-CA', { timeZone: data.timezone, hour: 'numeric', hourCycle: 'h23' }).format(new Date(data.refreshedAt)));
  const greeting = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}${commands?.displayName ? `, ${commands.displayName.split(' ')[0]}` : ''}`;
  const updated = timestamp(data.refreshedAt, data.timezone, true);
  // A zero is a fact and is shown; a metric from a source that failed is absent, never zero.
  const periodPerformance = performance.filter(metric => !ignoresPeriod(metric.key));
  const currentPerformance = performance.filter(metric => ignoresPeriod(metric.key));
  const financeUnavailable = unavailable.some(result => result.source === 'Finance');
  const activityFailed = sources.filter(source => source.health.some(health => health.key.endsWith(':activity-unavailable')));
  // Business performance appears only for period figures or for Finance being unknown, never as an empty frame.
  const availableOptional = [...(periodPerformance.length || financeUnavailable ? ['performance'] : []), ...(activity.length || activityFailed.length ? ['activity'] : [])];
  const readable = new Set(['attention', ...(mine.length ? ['priorities'] : []), ...areas.map(areaWidgetId), ...(today.length || upcoming.length || sources.some(source => source.obligationTotals && (source.obligationTotals.today || source.obligationTotals.upcoming)) || unavailable.some(result => ['CRM','Work','Support'].includes(result.source)) ? ['obligations'] : []), ...availableOptional.filter(key => continuous || !preferences.hidden.includes(key))]);
  const periodLabel = data.query.when === 'today' ? 'Today' : data.query.when === 'week' ? 'Last 7 days' : 'This month';
  // A figure a shown area card already holds is not repeated in the overview row; one no shown card holds
  // stays there, so hiding a card brings its figures back rather than losing them.
  const carried = new Set(areas.filter(area => !hiddenCards.has(areaWidgetId(area))).flatMap(area => area.figures.map(figure => figure.key)));
  const overview = [...data.kpis, ...currentPerformance].filter(metric => !carried.has(metric.key));
  // Home panels take the height of what they hold; only the payment chart reserves a plot height.
  const widgets: Record<string, DashboardWidgetContent> = {
    attention: { kind: 'node', sizing: 'content', node: <OperationalPanel density="compact" title="Needs attention" icon={CircleAlert} action={<ViewNav label="Attention filters" size="small" items={attentionFilters.map(filter => ({ key: filter.label, label: filter.label, href: href({ scope: filter.scope, attention: filter.attention }), current: data.query.scope === filter.scope && data.query.attention === filter.attention }))}/>}>
      {categories.length ? <nav aria-label="Attention category totals" className="mb-2 flex flex-wrap gap-x-4 gap-y-2">{categories.map(category => <Link key={category.key} href={category.href} className="text-xs text-accent-text hover:underline"><strong className="tabular-nums">{category.total}</strong> {category.label}</Link>)}</nav> : null}
      {attention.length ? <><AttentionList rows={expanded ? attention : attention.slice(0,6)} timezone={data.timezone} agent={toggleAgent}/>{attention.length > 6 ? <Button tone="text" size="small" onClick={() => setExpanded(value => !value)}>{expanded ? 'Show fewer' : 'Show all'}<ChevronDown aria-hidden className="size-3"/></Button> : null}</> : <CompactEmptyState kind={unavailable.length ? 'unavailable' : 'empty'}>{unavailable.length ? 'No matching items from the sources that loaded.' : data.query.scope === 'mine' ? 'Nothing assigned to you needs attention.' : data.query.attention === 'all' ? boundedChecks.length ? 'Nothing found needs attention.' : 'Nothing needs attention.' : 'No items match this attention filter.'}</CompactEmptyState>}
      {boundedChecks.map(check => <p key={check.key} className="mt-2 text-xs text-muted">{check.detail}. <Link href={check.href} className="underline">Review the full source</Link></p>)}
    </OperationalPanel> },
    priorities: { kind: 'node', sizing: 'content', node: <OperationalPanel density="compact" title="My priorities" icon={ListTodo}><ol className="grid gap-3 @min-[40rem]/home:grid-cols-3">{mine.map((row,index) => <li key={row.key} className="rounded border border-border px-3"><Link data-home-record={row.key} href={row.destination.href} className="flex items-start gap-3 py-3 hover:bg-hover"><span className="text-sm tabular-nums text-muted">{index+1}</span><div className="min-w-0"><p className="break-words text-sm font-medium">{row.title}</p><p className="mt-1 text-xs text-muted">{row.source} - {row.dueAt ? timestamp(row.dueAt,data.timezone) : row.description || row.status}</p></div></Link></li>)}</ol></OperationalPanel> },
    obligations: { kind: 'node', sizing: 'content', node: <OperationalPanel density="compact" title="Today and upcoming" icon={CalendarClock} action={<ViewNav label="Obligation period" size="small" items={[{ key: 'today', label: 'Today', href: href({schedule:'today'}), current:data.query.schedule==='today' },{ key:'upcoming',label:'Upcoming',href:href({schedule:'upcoming'}),current:data.query.schedule==='upcoming' }]}/>}>
      <p className="mb-2 text-xs text-muted">{data.query.schedule === 'today' ? data.date : `Next 7 days · ${upcomingLabel}`}</p>
      {unavailable.some(result => ['CRM','Work','Support'].includes(result.source)) ? <p role="status" className="mb-2 text-xs text-muted">Some of this couldn&apos;t load, so the list may be incomplete.</p> : null}
      <Obligations rows={(data.query.schedule === 'today' ? today : upcoming).slice(0,8)} timezone={data.timezone} empty="Nothing else is due."/>
      <nav aria-label="Full obligation views" className="mt-3 flex flex-wrap gap-3 text-xs">{sources.filter(source => ['Work','CRM','Support'].includes(source.source) && source.obligationTotals && (source.obligationTotals.today || source.obligationTotals.upcoming)).map(source => <Link key={source.source} className="text-accent-text hover:underline" href={source.source === 'Work' ? `/organizations/${data.organizationId}/schedule?on=${data.query.schedule==='today'?data.date:upcomingLabel.slice(0,10)}&view=${data.query.schedule==='today'?'day':'week'}` : source.source === 'CRM' ? `/organizations/${data.organizationId}/crm/tasks?status=open` : `/organizations/${data.organizationId}/support/cases?status=active`}>Open {source.source === 'Work' ? 'Schedule' : source.source === 'CRM' ? 'CRM tasks' : 'Cases'}</Link>)}</nav>
    </OperationalPanel> },
    performance: { kind:'node', sizing: 'content', node:<OperationalPanel density="compact" title="Business performance" icon={TrendingUp} action={<ViewNav label="Reporting period" size="small" items={(['today','week','month'] as const).map(when=>({key:when,label:when==='today'?'Today':when==='week'?'Last 7 days':'This month',href:href({when}),current:data.query.when===when}))}/>}>
      {financeUnavailable ? <p role="status" className="mb-3 text-xs text-muted">Finance is unavailable. Its amounts and payment chart are unknown.</p> : null}
      {periodPerformance.length ? <div className="grid min-w-0 grid-cols-2 gap-3">{periodPerformance.map(metric=><div key={metric.key} className="grid" title={metric.definition}><MetricTile label={metric.label} value={metric.value} href={metric.href}/></div>)}</div> : null}
      <PaymentTrend trends={sources.flatMap(source=>source.trends)} period={periodLabel}/>
    </OperationalPanel> },
    ...Object.fromEntries(areas.map(area => [areaWidgetId(area), { kind: 'node', sizing: 'row', node: <BusinessAreaCard area={area}/> } satisfies DashboardWidgetContent])),
    activity: {kind:'node', sizing: 'content', node:<OperationalPanel density="compact" title="Recent activity" icon={Activity}>
      {activityFailed.length ? <p role="status" className="text-xs text-muted">Recent activity couldn&apos;t load for {activityFailed.map(source=>source.source).join(', ')}.</p> : null}
      <ul className="divide-y divide-border">{activity.map(item=><li key={item.key}><Link href={item.href} className="flex flex-wrap items-start justify-between gap-2 py-2.5 hover:bg-hover"><div className="min-w-0"><p className="break-words text-sm">{item.title}</p><p className="mt-1 text-xs text-muted">{item.source}</p></div><time className="text-xs text-muted" dateTime={item.at}>{timestamp(item.at,data.timezone)}</time></Link></li>)}</ul>
    </OperationalPanel>},
  };
  const meta = <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
    <span><time dateTime={data.date}>{new Intl.DateTimeFormat('en-CA',{dateStyle:'full',timeZone:'UTC'}).format(new Date(`${data.date}T12:00:00Z`))}</time>{browserTimezone!==data.timezone?` | ${data.timezone}`:''}</span>
    <span aria-hidden>·</span>
    <Button tone="ghost" size="tiny" aria-label={`Updated ${updated}. Refresh ${page}`} disabled={refreshing} onClick={()=>refresh(()=>router.refresh())} className="-mx-1 gap-1 px-1 font-normal text-muted">
      <time dateTime={data.refreshedAt}>Updated {updated}</time><RefreshCw aria-hidden className={cx('size-3',refreshing&&'animate-spin')}/>
    </Button>
  </span>;
  return <DashboardEditingProvider available={continuous}><AppPage data-dashboard-page className="@container/home" aria-busy={refreshing}>
    <PageHeader title={greeting} breadcrumbLabel={page} meta={meta} actions={<>{continuous ? <CustomizeDashboardButton/> : availableOptional.length ? <CustomizeHome hidden={preferences.hidden} toggle={preferences.toggle} available={availableOptional} page={page}/> : null}<QuickActions actions={data.quickActions}/></>}/>
    {preferences.error ? <p role="alert" className="text-sm text-danger">{preferences.error}</p> : null}
    {unavailable.length && !outage.dismissed ? <div role="alert" className="flex items-start justify-between gap-2 rounded-lg border border-border bg-warning/10 px-4 py-3 text-xs"><div><p className="font-medium">Some sources are temporarily unavailable</p><p className="mt-1">{unavailable.map(result=>result.source).join(', ')} could not load. Refresh to try again.</p></div><DismissButton label="Close notice" onClick={outage.dismiss} className="-my-2 -mr-3" /></div> : null}
    {/* Every overview figure is current, independent of the reporting period; each tile is as wide as its label and figure. */}
    {overview.length ? <section aria-label="Business overview" data-home-overview className="flex flex-wrap gap-3">{overview.map(metric=><div key={metric.key} className="flex" title={metric.definition}><MetricTile layout="inline" label={metric.label} value={metric.value} href={metric.href}/></div>)}</section> : null}
    {continuous
      ? <DashboardLayoutGrid key={registry.length} registry={registry} saved={arrangement.saved} readable={[...readable]} widgets={widgets} onSave={arrangement.onSave} onReset={arrangement.onReset} label={`Organization ${page}`}/>
      : <DashboardLayoutGrid key={registry.length} registry={registry} saved={homeLayout} readable={[...readable]} widgets={widgets} label={`Organization ${page}`}/>}
  </AppPage></DashboardEditingProvider>;
}
