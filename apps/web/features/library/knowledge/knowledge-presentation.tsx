import { Badge } from '@/components/display/data';
import { ViewNav } from '@/components/navigation/view-nav';
import { knowledgeHref } from '@/lib/route/library';
import type { KnowledgeArticleStatus } from '@/lib/domain/knowledge/articles';
import type { Capability } from '@/lib/domain/tenancy/capabilities';

/** What this member may do with Knowledge articles. Hiding a control is courtesy; the database decides. */
export function knowledgeAccess(capabilities: readonly string[]) {
  const has = (capability: Capability) => capabilities.includes(capability);
  const edit = has('knowledge.edit');
  return { read: edit || has('knowledge.read'), edit, publish: has('knowledge.publish') };
}

/** Library → Knowledge's two collections: the organization's own articles, and the websites agents answer from. */
export function KnowledgeViews({ organizationId, current, websites }: { organizationId: string; current: 'articles' | 'websites'; websites: boolean }) {
  if (!websites) return null;
  return (
    <ViewNav
      label="Knowledge"
      current={current}
      className="self-start"
      views={[
        { key: 'articles', label: 'Articles', href: knowledgeHref(organizationId) },
        { key: 'websites', label: 'Websites', href: knowledgeHref(organizationId, 'websites') },
      ]}
    />
  );
}

export const STATUS_LABEL: Record<KnowledgeArticleStatus, string> = { draft: 'Draft', published: 'Published', archived: 'Archived' };

/** An article's state for a writer: what readers see, and whether a draft is waiting. */
export function KnowledgeStatus({ status, hasDraft }: { status: KnowledgeArticleStatus; hasDraft: boolean }) {
  if (status === 'published' && hasDraft) return <Badge tone="warning">Published · draft changes</Badge>;
  return <Badge tone={status === 'published' ? 'success' : 'neutral'}>{STATUS_LABEL[status]}</Badge>;
}

export function formatKnowledgeDate(value: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone }).format(new Date(value));
}
