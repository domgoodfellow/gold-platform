'use client';

import { useActionState, useEffect, useId, useRef } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { changeKnowledgeArticleAction, restoreKnowledgeRevisionAction, type KnowledgeActionState } from './actions';

type Operation = 'publish' | 'discard' | 'archive' | 'unarchive';

/**
 * One change to a whole article from its page: publish its draft, discard the draft, archive it or
 * bring it back. The ones that take something away from readers ask first.
 */
export function KnowledgeArticleChange({ organizationId, articleId, version, operation }: {
  organizationId: string; articleId: string; version: number; operation: Operation;
}) {
  const formId = useId();
  const [state, action, pending] = useActionState<KnowledgeActionState, FormData>(changeKnowledgeArticleAction, { error: null });
  useEffect(() => { if (state.error) toast.error(state.error); }, [state]);
  const fields = <>
    <input type="hidden" name="organizationId" value={organizationId} />
    <input type="hidden" name="articleId" value={articleId} />
    <input type="hidden" name="version" value={version} />
    <input type="hidden" name="operation" value={operation} />
  </>;

  if (operation === 'discard' || operation === 'archive') {
    return <>
      <form id={formId} action={action} className="hidden">{fields}</form>
      <ConfirmSubmit
        formId={formId}
        pending={pending}
        tone={operation === 'archive' ? 'danger' : 'secondary'}
        label={operation === 'archive' ? 'Archive' : 'Discard draft'}
        confirmLabel={operation === 'archive' ? 'Archive article' : 'Discard draft'}
        description={operation === 'archive'
          ? 'Members will no longer find this article. Its history is kept, and it can be restored.'
          : 'The draft is deleted. Members keep reading the published revision.'}
      />
    </>;
  }
  return (
    <form action={action}>
      {fields}
      <Button type="submit" size="small" tone={operation === 'publish' ? 'primary' : 'secondary'} disabled={pending}>
        {operation === 'publish' ? (pending ? 'Publishing…' : 'Publish') : pending ? 'Restoring…' : 'Restore from archive'}
      </Button>
    </form>
  );
}

/** Copies one earlier revision into the draft; the history itself does not change. */
export function RestoreKnowledgeRevision({ organizationId, articleId, version, revisionId, revisionNumber }: {
  organizationId: string; articleId: string; version: number; revisionId: string; revisionNumber: number;
}) {
  const [state, action, pending] = useActionState<KnowledgeActionState, FormData>(restoreKnowledgeRevisionAction, { error: null });
  useEffect(() => { if (state.error) toast.error(state.error); }, [state]);
  return (
    <form action={action}>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="articleId" value={articleId} />
      <input type="hidden" name="version" value={version} />
      <input type="hidden" name="revisionId" value={revisionId} />
      <Button type="submit" size="small" tone="secondary" disabled={pending} aria-label={`Restore revision ${revisionNumber} as draft`}>
        {pending ? 'Restoring…' : 'Restore as draft'}
      </Button>
    </form>
  );
}

const NOTICES: Record<string, string> = {
  published: 'Article published.',
  saved: 'Draft saved.',
  restored: 'Revision restored as a draft.',
  'done=publish': 'Article published.',
  'done=discard': 'Draft discarded.',
  'done=archive': 'Article archived.',
  'done=unarchive': 'Article restored from the archive.',
};

/**
 * The toast for a change that ended by opening another page, said once. The address keeps nothing
 * after it: the marker is removed so a reload or Back does not say it again.
 */
export function KnowledgeNotice() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const said = useRef(false);
  useEffect(() => {
    if (said.current) return;
    const key = ['published', 'saved', 'restored'].find((name) => params.get(name) === '1') ?? (params.get('done') ? `done=${params.get('done')}` : null);
    if (!key || !NOTICES[key]) return;
    said.current = true;
    toast.success(NOTICES[key]);
    const kept = new URLSearchParams(params);
    for (const name of ['published', 'saved', 'restored', 'done']) kept.delete(name);
    const query = kept.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [params, pathname, router]);
  return null;
}
