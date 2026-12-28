'use client';

import { useCallback, useMemo, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { AlertTriangle, History, Info, ListOrdered, LockKeyhole, Network } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { tabListStyles, tabTriggerStyles } from '@/components/ui/tab-styles';
import { PageHeader, type PageHeaderCrumb } from '@/components/headers/page-header';
import { Button } from '@/components/controls/button';
import { ConfigureMenu } from '@/components/controls/configure-menu';
import { cx } from '@/components/class-names';
import { Card } from '@/components/surfaces/card';
import { activityLabel, type ManagedWorkflow, type WorkflowLink } from '@/lib/domain/automation/registry/view';
import { projectManagedWorkflow } from '@/lib/domain/automation/workflow-graph';
import { AutomationState, automationTime } from '../workspace/operating-ui';
import { nodeHeading, type WorkflowView } from '../workbench/renderer';
import { useDesktop } from '../workbench/use-desktop';
import { WorkflowList } from '../workbench/workflow-list';

// Loaded only where it is drawn, so a phone never downloads it.
const WorkflowCanvas = dynamic(() => import('../workbench/workflow-canvas'), { ssr: false, loading: () => <div className="h-144 w-full" /> });

const VIEWS = [
  { value: 'canvas', label: 'Canvas', Icon: Network },
  { value: 'list', label: 'Steps', Icon: ListOrdered },
] as const;

const DETAILS = 'details';
const ACTIVITY = 'activity';

export const MANAGED_STATE_LABEL = { on: 'Enabled', setup: 'Enabled', off: 'Disabled' } as const;

export type ManagedActivity = { id: string; action: string; at: string; href?: string };

/**
 * One built-in workflow: its steps, drawn by the same two renderers as a workflow the business wrote,
 * with an inspector that explains and never edits. Settings open the page that owns them; there is no
 * second editor here and no switch, because GildOps runs it with the feature it belongs to.
 */
export function ManagedWorkflowView({ workflow, crumbs, activity, timezone, workflowHref, extra }: {
  workflow: ManagedWorkflow;
  /** The pages above this one. */
  crumbs: PageHeaderCrumb[];
  /** Recent events it wrote; null when its records are not activity events. */
  activity: ManagedActivity[] | null;
  timezone: string;
  /** Prefix of another built-in workflow's address. */
  workflowHref: string;
  /** More facts for the details panel. Administration adds the addresses that perform it. */
  extra?: { label: string; value: ReactNode }[];
}) {
  const desktop = useDesktop();
  const graph = useMemo(() => projectManagedWorkflow(workflow), [workflow]);
  const [selected, setSelected] = useState<string>('trigger');
  const [inspecting, setInspecting] = useState(false);
  const [view, setView] = useState<WorkflowView>('canvas');
  const shown: WorkflowView = desktop ? view : 'list';
  const select = useCallback((id: string) => { setSelected(id); setInspecting(true); }, []);
  const size = desktop ? 'tiny' : 'default';

  const node = graph.nodes.find((entry) => entry.id === selected);
  const step = workflow.steps.find((entry) => entry.key === selected);
  const label = new Map(graph.nodes.map((entry) => [entry.id, entry.label]));
  const reads = (edge: { label: string }, other: string) => (edge.label ? `${label.get(other)} (${edge.label})` : label.get(other));
  const before = graph.edges.filter((edge) => edge.target === selected);
  const after = graph.edges.filter((edge) => edge.source === selected);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <PageHeader
        title={workflow.name}
        crumbs={crumbs}
        meta={<AutomationState value={MANAGED_STATE_LABEL[workflow.state]} />}
        actions={<>
          <Button size={size} tone="secondary" aria-pressed={selected === DETAILS} onClick={() => select(DETAILS)}><Info aria-hidden className="size-3.5" /> Details</Button>
          {activity ? <Button size={size} tone="secondary" aria-pressed={selected === ACTIVITY} onClick={() => select(ACTIVITY)}><History aria-hidden className="size-3.5" /> Activity</Button> : null}
          <ConfigureMenu size={size} items={workflow.settings} />
        </>}
      />

      {workflow.setup ? (
        <Alert>
          <AlertTriangle aria-hidden />
          <AlertDescription className="flex flex-wrap items-center gap-x-3 text-current">
            {workflow.setup.reason}
            {workflow.setup.fix ? <Link href={workflow.setup.fix.href} className="text-accent-text underline underline-offset-4">{workflow.setup.fix.label}</Link> : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {desktop ? (
        <div role="group" aria-label="View" data-slot="tabs-list" data-variant="segmented" className={tabListStyles()}>
          {VIEWS.map(({ value, label: name, Icon }) => (
            <button key={value} type="button" data-slot="tabs-trigger" aria-pressed={view === value} onClick={() => setView(value)} className={tabTriggerStyles}>
              <Icon aria-hidden className="size-4" />{name}
            </button>
          ))}
        </div>
      ) : null}

      <Card className="min-w-0 p-0">
        <div className="grid min-w-0 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section aria-label="Workflow steps" className={cx('min-w-0 bg-secondary', inspecting ? 'hidden lg:block' : '', shown === 'list' ? 'p-4 sm:p-6' : '')}>
            {shown === 'canvas'
              ? <WorkflowCanvas graph={graph} selectedId={selected} onSelect={select} />
              : <div className="mx-auto w-full max-w-xl"><WorkflowList graph={graph} selectedId={selected} onSelect={select} /></div>}
          </section>
          <aside aria-label="Inspector" className={cx('min-w-0 border-border lg:border-l', inspecting ? '' : 'hidden lg:block')}>
            <div className="flex items-center justify-between gap-2 border-b border-border p-4">
              <h2 className="text-sm font-semibold">{selected === DETAILS ? 'Details' : selected === ACTIVITY ? 'Recent activity' : node ? `${nodeHeading(node)} · ${node.label}` : 'Select a step'}</h2>
              <Button size="default" tone="text" className="lg:hidden" onClick={() => setInspecting(false)}>Back to steps</Button>
            </div>
            <div className="p-4">
              {selected === DETAILS ? (
                <Facts>
                  <Fact label="What it does">{workflow.purpose}</Fact>
                  <Fact label="Starts when">{workflow.trigger.label}</Fact>
                  <Fact label="Workspace">{workflow.workspaceLabel}</Fact>
                  <Fact label="Comes with">{workflow.includedWith.join(', ')}</Fact>
                  <Fact label="Changing it">
                    {workflow.settings.length ? 'Through the settings its steps name. The steps themselves are fixed.'
                      : workflow.settingsWithheld ? 'Your role cannot change its settings.' : 'It has no settings.'}
                  </Fact>
                  <Fact label="Records"><Links links={workflow.records} /></Fact>
                  <Fact label="Works with"><Links links={workflow.related.map((entry) => ({ key: entry.key, label: entry.name, href: `${workflowHref}/${entry.key}` }))} /></Fact>
                  <Fact label="Your workflows can start when">{workflow.canStart.join('; ')}</Fact>
                  {extra?.map((fact) => <Fact key={fact.label} label={fact.label}>{fact.value}</Fact>)}
                  <Fact label="Version">{workflow.revision}</Fact>
                </Facts>
              ) : null}

              {selected === ACTIVITY ? (
                activity?.length ? (
                  <ul className="divide-y divide-border text-sm">
                    {activity.map((entry) => (
                      <li key={entry.id} className="flex items-center justify-between gap-3 py-2">
                        {entry.href ? <Link href={entry.href} className="text-accent-text hover:underline">{activityLabel(entry.action)}</Link> : <span>{activityLabel(entry.action)}</span>}
                        <time dateTime={entry.at} className="shrink-0 text-xs text-subtle">{automationTime(entry.at, timezone)}</time>
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-subtle">Nothing recorded yet.</p>
              ) : null}

              {selected === 'trigger' && node ? <Facts><Fact label="Starts when">{node.label}</Fact><Fact label="Leads to">{after.map((edge) => label.get(edge.target)).join(', ')}</Fact></Facts> : null}

              {step ? (
                <Facts>
                  <Fact label="Detail">{step.detail}</Fact>
                  <Fact label="Happens after">{before.map((edge) => reads(edge, edge.source)).join('; ')}</Fact>
                  <Fact label="Leads to">{after.length ? after.map((edge) => reads(edge, edge.target)).join('; ') : 'The end'}</Fact>
                  <Fact label="Always">{step.fixed ? <span className="flex items-start gap-2"><LockKeyhole aria-hidden className="mt-0.5 size-3.5 shrink-0 text-subtle" />{step.fixed}</span> : null}</Fact>
                  <Fact label="Changed in">{step.setting ? <Links links={[step.setting]} /> : null}</Fact>
                  <Fact label="Recorded in">{step.record ? <Links links={[step.record]} /> : null}</Fact>
                </Facts>
              ) : null}
            </div>
          </aside>
        </div>
      </Card>
    </div>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="flex flex-col gap-4 text-sm">{children}</dl>;
}

/** Nothing to say is said by leaving the line out. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined || children === '') return null;
  return <div className="flex flex-col gap-1 empty:hidden has-[dd:empty]:hidden"><dt className="text-xs text-subtle">{label}</dt><dd>{children}</dd></div>;
}

function Links({ links }: { links: WorkflowLink[] }) {
  return links.length ? (
    <span className="flex flex-wrap gap-x-4 gap-y-1">
      {links.map((link) => <Link key={link.key} href={link.href} className="text-accent-text underline-offset-4 hover:underline">{link.label}</Link>)}
    </span>
  ) : null;
}
