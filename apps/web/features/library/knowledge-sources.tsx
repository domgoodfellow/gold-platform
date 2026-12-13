import Link from 'next/link';
import { Badge } from '@/components/display/data';
import { OperationalPanel, PanelState } from '@/components/operational/primitives';
import { cx, FOCUS_RING } from '@/components/class-names';

export type KnowledgeSource = { id: string; label: string; published: boolean; agents: { id: string; name: string }[] };

/**
 * Library → Knowledge: every source an agent can answer from, and which agents use each (ADR-064,
 * preview). Library lists the sources; an agent's own Knowledge section assigns them, so each agent
 * links there. Today the only kind of source is a business's published website, which Studio owns.
 */
export function KnowledgeSources({ organizationId, sources }: { organizationId: string; sources: KnowledgeSource[] }) {
  const base = `/organizations/${organizationId}`;
  return (
    <OperationalPanel title="Knowledge sources" href={`${base}/ai/agents`} hrefLabel="Agents">
      {sources.length ? (
        <ul className="divide-y divide-border">
          {sources.map((source) => (
            <li key={source.id} data-knowledge-source={source.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3 text-sm">
              <div className="min-w-0">
                <Link href={`${base}/studio/website`} className={cx('font-medium hover:underline', FOCUS_RING)}>{source.label}</Link>
                <p className="mt-1 text-xs text-muted">
                  {source.agents.length ? <>Used by {source.agents.map((agent, index) => <span key={agent.id}>{index ? ', ' : ''}<Link href={`${base}/ai/agents/${agent.id}?section=knowledge`} className={cx('text-accent-text hover:underline', FOCUS_RING)}>{agent.name}</Link></span>)}</> : 'Not used by any agent'}
                </p>
              </div>
              <Badge>{source.published ? 'Published' : 'Not published'}</Badge>
            </li>
          ))}
        </ul>
      ) : (
        <PanelState action={<Link href={`${base}/studio/website`} className={cx('text-sm text-accent-text hover:underline', FOCUS_RING)}>Open Website</Link>}>Publish a website in Studio before agents can answer from it.</PanelState>
      )}
    </OperationalPanel>
  );
}
