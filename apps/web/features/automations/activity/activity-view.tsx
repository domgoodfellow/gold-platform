'use client';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DataTable } from '@/components/display/table';
import { Button } from '@/components/controls/button';
import { TextInput } from '@/components/controls/inputs';
import { InfoPopover } from '@/components/controls/info-popover';
import {
  PageDrawer,
  PageDrawerContent,
  PageDrawerHeader,
  PageDrawerTitle,
  PageDrawerDescription,
} from '@/components/panels/page-drawer';
import type { RunEvidence } from '@/lib/domain/automation/evidence';
import { ACTION_LABELS } from '@/lib/domain/automation/workflow-nodes';
import { activityLabel } from '@/lib/domain/automation/registry/view';
import type { ActionKind, AutomationRun } from '@/lib/domain/automation/rules';
import type { MessageDelivery } from '@/lib/domain/automation/templates';
import {
  AutomationState,
  automationDiagnostic,
  automationTime,
} from '../workspace/operating-ui';
import { SelectField } from '@/components/controls/select-field';

export type ActivityFilters = {
  when: string;
  q: string;
  stream: string;
  outcome: string;
  state: string;
  rule: string;
  page: number;
  from?: string;
  to?: string;
};
export function ActivityView({
  organizationId,
  timezone,
  runs,
  deliveries,
  evidence,
  selectedDelivery,
  filters,
  next,
  presentRuleIds,
}: {
  organizationId: string;
  timezone: string;
  runs: AutomationRun[];
  deliveries: MessageDelivery[];
  /** The opened run with what started it and what became of it. */
  evidence?: RunEvidence | null;
  selectedDelivery?: MessageDelivery;
  filters: ActivityFilters;
  next: boolean;
  presentRuleIds: string[];
}) {
  const router = useRouter();
  const base = `/organizations/${organizationId}/automations`;
  const href = (change: Record<string, string>) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters))
      if (String(value)) query.set(key, String(value));
    for (const [key, value] of Object.entries(change)) {
      if (value) query.set(key, value);
      else query.delete(key);
    }
    return `${base}/runs?${query}`;
  };
  const selectedRun = evidence?.run;
  const close = () =>
    router.push(href({ run: '', delivery: '' }), { scroll: false });
  return (
    <div className="min-w-0">
      <form className="my-3 flex flex-wrap items-center gap-2">
        {filters.from && filters.to ? <><input type="hidden" name="from" value={filters.from} /><input type="hidden" name="to" value={filters.to} /><span className="text-xs text-muted">{filters.from} to {filters.to} (exclusive)</span></> : null}
        <TextInput
          name="q"
          aria-label="Search execution history"
          placeholder="Search automation name…"
          defaultValue={filters.q}
          className="w-56"
          size="small"
        />
        <SelectField name="when" aria-label="History period" defaultValue={filters.when} onValueChange={(next) => router.push(href({ when: next, from: '', to: '', page: '1' }))} size="small" options={[{ value: 'today', label: 'Today' }, { value: 'week', label: 'Last 7 days' }, { value: 'month', label: 'Last 30 days' }, { value: 'all', label: 'All history' }]} />
        <SelectField name="stream" aria-label="Activity stream" defaultValue={filters.stream} size="small" options={[{ value: 'runs', label: 'Executions' }, { value: 'deliveries', label: 'Message deliveries' }]} />
        {filters.stream === 'deliveries' ? (
          <SelectField name="state" aria-label="Delivery" defaultValue={filters.state} size="small" options={[{ value: '', label: 'All deliveries' }, { value: 'queued', label: 'Queued' }, { value: 'sending', label: 'Sending' }, { value: 'sent', label: 'Accepted' }, { value: 'failed', label: 'Failed' }, { value: 'uncertain', label: 'Uncertain' }, { value: 'withheld', label: 'Withheld' }]} />
        ) : (
          <SelectField name="outcome" aria-label="Run outcome" defaultValue={filters.outcome} size="small" options={[{ value: '', label: 'All outcomes' }, { value: 'done', label: 'Completed' }, { value: 'failed', label: 'Failed' }, { value: 'skipped', label: 'Nothing to do' }, { value: 'withheld', label: 'Withheld' }]} />
        )}
        {filters.rule && (
          <input type="hidden" name="rule" value={filters.rule} />
        )}
        <Button size="small" tone="secondary">
          Apply filters
        </Button>
        <Link
          href={`${base}/runs?when=all`}
          className="text-xs text-accent-text"
        >
          Clear filters
        </Link>
      </form>
      <p className="mb-3 text-xs text-subtle">{timezone}</p>
      {filters.rule && (
        <p className="mb-3 text-xs">
          Filtered to one rule.{' '}
          {presentRuleIds.includes(filters.rule) && (
            <Link className="text-accent-text" href={`${base}/workflows/${filters.rule}`}>
              Open workflow
            </Link>
          )}
        </p>
      )}
      {filters.stream === 'deliveries' ? (
        <DataTable
          rows={deliveries}
          rowKey={(d) => d.id}
          empty="No message deliveries match these filters."
          columns={[
            {
              key: 'at',
              header: 'Queued',
              cell: (d) => automationTime(d.queuedAt, timezone),
            },
            {
              key: 'rule',
              header: 'Automation',
              cell: (d) => (
                <Link
                  className="text-accent-text hover:underline"
                  href={href({ delivery: d.id })}
                >
                  {d.ruleName}
                </Link>
              ),
            },
            { key: 'channel', header: 'Channel', cell: (d) => d.channel },
            { key: 'recipient', header: 'Recipient', cell: (d) => d.recipient },
            {
              key: 'state',
              header: 'Delivery',
              cell: (d) => <AutomationState value={d.providerState ?? d.state} />,
            },
            {
              key: 'sent',
              header: 'Accepted',
              cell: (d) =>
                d.sentAt ? automationTime(d.sentAt, timezone) : 'Not recorded',
            },
          ]}
        />
      ) : (
        <DataTable
          rows={runs}
          rowKey={(r) => r.id}
          empty="No execution attempts match these filters."
          columns={[
            {
              key: 'at',
              header: 'Time',
              cell: (r) => automationTime(r.occurredAt, timezone),
            },
            {
              key: 'rule',
              header: 'Automation',
              cell: (r) => (
                <Link
                  className="text-accent-text hover:underline"
                  href={href({ run: r.id })}
                >
                  {r.ruleName}
                </Link>
              ),
            },
            {
              key: 'result',
              header: 'Outcome',
              cell: (r) => <AutomationState value={r.outcome} />,
            },
            {
              key: 'subject',
              header: 'Related record',
              cell: (r) => (
                <Link
                  className="text-accent-text hover:underline"
                  href={`/organizations/${organizationId}/${r.subjectType === 'asset' ? 'assets' : 'work'}/${r.subjectId}`}
                >
                  {r.subjectType === 'asset' ? 'Asset' : 'Work'} ·{' '}
                  {r.subjectId.slice(0, 8)}
                </Link>
              ),
            },
            {
              key: 'detail',
              header: 'Detail',
              cell: (r) => (
                <span className="line-clamp-2 text-xs text-subtle">
                  {r.detail
                    ? automationDiagnostic(r.detail)
                    : 'Execution completed'}
                </span>
              ),
            },
          ]}
        />
      )}
      <div className="mt-3 flex items-center gap-4 text-xs">
        <span>Page {filters.page} · up to 50 records per page</span>
        {filters.page > 1 && (
          <Link href={href({ page: String(filters.page - 1) })}>Previous</Link>
        )}
        {next && (
          <Link href={href({ page: String(filters.page + 1) })}>Next</Link>
        )}
      </div>
      <PageDrawer
        widthKey="automations.activity.inspection"
        open={!!selectedRun || !!selectedDelivery}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <PageDrawerContent>
          <PageDrawerHeader>
            <PageDrawerTitle>
              {selectedDelivery
                ? 'Delivery inspection'
                : 'Execution inspection'}
            </PageDrawerTitle>
            <PageDrawerDescription>
              {selectedDelivery?.ruleName ?? selectedRun?.ruleName}
            </PageDrawerDescription>
          </PageDrawerHeader>
          <div className="space-y-4 text-sm">
            {selectedRun && (
              <>
                <div className="flex items-center gap-1">
                  <AutomationState value={selectedRun.outcome} />
                  <InfoPopover label="About runs">
                    The name and version are as they were when it ran. Completed means its steps finished; a queued message or tool call has its own result below.
                  </InfoPopover>
                </div>
                <dl className="space-y-3">
                  <div>
                    <dt className="text-xs text-subtle">Started by</dt>
                    <dd>
                      {evidence.cause?.kind === 'event' ? `${activityLabel(evidence.cause.action)}, ${automationTime(evidence.cause.at, timezone)}`
                        : evidence.cause?.kind === 'reading' ? `Reading of ${evidence.cause.label}, ${automationTime(evidence.cause.at, timezone)}`
                          : selectedRun.triggerKind === 'schedule' ? 'The clock, before a job'
                            : selectedRun.triggerKind === 'tool' ? 'An earlier run'
                              : 'Not recorded'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-subtle">Ran</dt>
                    <dd>{automationTime(selectedRun.occurredAt, timezone)}{selectedRun.ruleRevision ? ` · version ${selectedRun.ruleRevision}` : ''}{selectedRun.attempt > 1 ? ` · attempt ${selectedRun.attempt}` : ''}</dd>
                  </div>
                  {selectedRun.detail ? (
                    <div>
                      <dt className="text-xs text-subtle">Result</dt>
                      <dd className="mt-1 break-words">{automationDiagnostic(selectedRun.detail)}</dd>
                    </div>
                  ) : null}
                  {selectedRun.retryAt ? (
                    <div>
                      <dt className="text-xs text-subtle">Tried again</dt>
                      <dd>After {automationTime(selectedRun.retryAt, timezone)}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt className="text-xs text-subtle">Related record</dt>
                    <dd>
                      <Link
                        className="text-accent-text"
                        href={`/organizations/${organizationId}/${selectedRun.subjectType === 'asset' ? 'assets' : 'work'}/${selectedRun.subjectId}`}
                      >
                        Open{' '}
                        {selectedRun.subjectType === 'asset'
                          ? 'Asset'
                          : 'Work item'}
                      </Link>
                    </dd>
                  </div>
                </dl>
                {evidence.steps.length ? (
                  <Evidence title="Steps">
                    {evidence.steps.map((step) => (
                      <EvidenceRow key={step.position} label={ACTION_LABELS[step.kind as ActionKind] ?? step.kind} state={step.outcome} detail={step.detail ? automationDiagnostic(step.detail) : null} />
                    ))}
                  </Evidence>
                ) : null}
                {evidence.changes.length ? (
                  <Evidence title="Changes">
                    {evidence.changes.map((change) => (
                      <EvidenceRow key={change.id} label={<Link className="text-accent-text hover:underline" href={`/organizations/${organizationId}/work/${change.entityId}`}>{activityLabel(change.action)}</Link>} />
                    ))}
                  </Evidence>
                ) : null}
                {evidence.deliveries.length || evidence.toolResults.length ? (
                  <Evidence title="What followed">
                    {evidence.deliveries.map((delivery) => (
                      <EvidenceRow key={delivery.id} state={delivery.providerState ?? delivery.state} detail={delivery.detail}
                        label={<Link className="text-accent-text hover:underline" href={href({ stream: 'deliveries', delivery: delivery.id, run: '' })}>{delivery.channel === 'email' ? 'Email' : 'Text message'} to {delivery.recipient}</Link>} />
                    ))}
                    {evidence.toolResults.map((result) => (
                      <EvidenceRow key={result.id} label={<Link className="text-accent-text hover:underline" href={href({ run: result.id })}>Connected tool</Link>} state={result.outcome} detail={result.detail} />
                    ))}
                  </Evidence>
                ) : null}
                {selectedRun.parentRunId ? <Link className="block text-accent-text" href={href({ run: selectedRun.parentRunId })}>Open the run that asked for this</Link> : null}
                {presentRuleIds.includes(selectedRun.ruleId) ? (
                  <Link
                    className="block text-accent-text"
                    href={`${base}/workflows/${selectedRun.ruleId}`}
                  >
                    Open current workflow
                  </Link>
                ) : (
                  <p className="text-xs text-subtle">
                    This rule was deleted. Its execution history remains
                    recorded.
                  </p>
                )}
              </>
            )}
            {selectedDelivery && (
              <>
                <div className="flex items-center gap-1">
                  <AutomationState value={selectedDelivery.providerState ?? selectedDelivery.state} />
                  <InfoPopover label="About delivery states">
                    The message is kept as it was when queued; later template edits do not change it. Accepted means the email service took it from this business&apos;s address; Delivered comes from its later report. Uncertain means it may have gone but was never confirmed. It is not sent again, so check with the recipient before sending it yourself.
                  </InfoPopover>
                </div>
                <dl className="space-y-3">
                  <div>
                    <dt className="text-xs text-subtle">Channel / recipient</dt>
                    <dd className="break-all">
                      {selectedDelivery.channel} · {selectedDelivery.recipient}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-subtle">Queued</dt>
                    <dd>
                      {automationTime(selectedDelivery.queuedAt, timezone)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-subtle">Accepted</dt>
                    <dd>
                      {selectedDelivery.sentAt
                        ? automationTime(selectedDelivery.sentAt, timezone)
                        : 'Not recorded'}
                    </dd>
                  </div>
                  {selectedDelivery.providerStateAt ? (
                    <div>
                      <dt className="text-xs text-subtle">Reported by the email service</dt>
                      <dd>{automationTime(selectedDelivery.providerStateAt, timezone)}</dd>
                    </div>
                  ) : null}
                </dl>
                {selectedDelivery.runId ? <Link className="block text-accent-text" href={href({ stream: 'runs', state: '', run: selectedDelivery.runId, delivery: '' })}>Open the run that sent this</Link> : null}
                {selectedDelivery.detail && (
                  <p className="break-words rounded-md border border-border p-3">
                    {selectedDelivery.detail}
                  </p>
                )}
                <div className="rounded-md border border-border p-3">
                  <h3 className="mb-2 font-medium">
                    {selectedDelivery.subjectLine || 'Message content'}
                  </h3>
                  <p className="whitespace-pre-wrap break-words">
                    {selectedDelivery.body}
                  </p>
                </div>
              </>
            )}
          </div>
        </PageDrawerContent>
      </PageDrawer>
    </div>
  );
}

function Evidence({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1">
      <h3 className="text-sm font-medium">{title}</h3>
      <ol className="divide-y divide-border">{children}</ol>
    </section>
  );
}

function EvidenceRow({ label, state, detail }: { label: ReactNode; state?: string; detail?: string | null }) {
  return (
    <li className="flex flex-col gap-1 py-2">
      <span className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words">{label}</span>{state ? <AutomationState value={state} /> : null}</span>
      {detail ? <span className="break-words text-xs text-subtle">{detail}</span> : null}
    </li>
  );
}
