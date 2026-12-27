'use client';

import { useActionState, useEffect, useId } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { CopyField } from '@/components/controls/copy-field';
import { FormError, FormField } from '@/components/controls/form';
import { ErrorText, TextInput } from '@/components/controls/inputs';
import { StatePill } from '@/components/operational/primitives';
import { DividedList } from '@/components/surfaces/section';
import { PageDrawer, PageDrawerBody, PageDrawerContent, PageDrawerHeader, PageDrawerTitle, PageDrawerTrigger } from '@/components/panels/page-drawer';
import { shareAction, type WebsiteActionState } from '@/features/studio/website/actions';
import type { SiteShare } from '@/lib/domain/public-site/schema';

const INITIAL: WebsiteActionState = { error: null };
export const ANSWER: Record<NonNullable<SiteShare['response']>, { label: string; tone: 'success' | 'warning' }> = {
  approved: { label: 'Approved', tone: 'success' },
  changes_requested: { label: 'Asked for changes', tone: 'warning' },
};

function Link({ organizationId, timezone, share, versionId, versionNumber, origin, dirty }: {
  organizationId: string; timezone: string; share: SiteShare; versionId: string; versionNumber: number; origin: string; dirty: boolean;
}) {
  const [state, action, pending] = useActionState(shareAction, INITIAL);
  useEffect(() => { if (state.success) toast.success(state.success); }, [state]);
  const when = (value: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
  const ended = share.ended;
  const earlier = share.answers.slice(0, share.response ? -1 : undefined).reverse();
  const formId = `share-${share.id}`;
  const hidden = (operation: string) => (
    <>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="shareId" value={share.id} />
      <input type="hidden" name="revisionId" value={versionId} />
      <input type="hidden" name="operation" value={operation} />
    </>
  );
  return (
    <li className="grid gap-2 py-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{share.recipient ?? 'Anyone with the link'}</span>
        <span className="flex items-center gap-2 text-muted">Version {share.number}{share.response ? <StatePill tone={ANSWER[share.response].tone}>{ANSWER[share.response].label}</StatePill> : null}</span>
      </div>
      {share.note ? <blockquote className="whitespace-pre-wrap border-l-2 border-border pl-3">{share.note}</blockquote> : null}
      <span className="text-xs text-subtle">
        {share.respondedAt ? `${share.respondedName} answered ${when(share.respondedAt)}` : share.viewedAt ? `Opened ${when(share.viewedAt)}, no answer yet` : 'Not opened yet'}
      </span>
      <span className="text-xs text-subtle">{ended ? 'Ended' : 'Works until'} {when(share.expiresAt)}</span>
      {ended ? null : <CopyField value={`${origin}/shared/${share.token}`} label={`Link for ${share.recipient ?? 'anyone'}`} copiedMessage="Link copied" size="small" />}
      {earlier.length ? (
        <details>
          <summary className="cursor-pointer text-xs text-muted">Earlier answers</summary>
          <ul className="mt-2 grid gap-2">
            {earlier.map((answer) => <li key={answer.at} className="text-xs"><span className="text-muted">Version {answer.number}, {answer.name}, {when(answer.at)}: {ANSWER[answer.response].label.toLowerCase()}</span>{answer.note ? <p className="whitespace-pre-wrap">{answer.note}</p> : null}</li>)}
          </ul>
        </details>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {share.revisionId === versionId && !ended ? null : (
          <form action={action}>{hidden('point')}<Button tone="secondary" size="small" disabled={pending || dirty} title={dirty ? 'Save your changes first.' : undefined}>Show version {versionNumber} instead</Button></form>
        )}
        <form id={formId} action={action}>{hidden('revoke')}</form>
        <ConfirmSubmit formId={formId} label="Turn off" ariaLabel={`Turn off the link for ${share.recipient ?? 'anyone'}`} confirmLabel="Turn off link" description="The link stops working for everyone who has it." tone="secondary" size="small" pending={pending} />
      </div>
      <ErrorText>{state.error}</ErrorText>
    </li>
  );
}

/**
 * Private links to a version: whoever has one sees the whole website as it would be, with no
 * account, and can approve it or ask for changes. A link stays on its version until it is moved to
 * a newer one, so what was approved is what they saw.
 */
export function ShareSheet({ organizationId, timezone, versionId, versionNumber, shares, clientName, origin, dirty }: {
  organizationId: string; timezone: string; versionId: string; versionNumber: number; shares: readonly SiteShare[];
  /** The customer the website is for, who is who a link is usually sent to. */
  clientName: string | null;
  origin: string; dirty: boolean;
}) {
  const formId = useId();
  const [state, action, pending] = useActionState(shareAction, INITIAL);
  useEffect(() => { if (state.success) toast.success(state.success); }, [state]);
  return (
    <PageDrawer widthKey="studio.website.share">
      <PageDrawerTrigger asChild><Button type="button" tone="text" size="small">Share</Button></PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>Share a private preview</PageDrawerTitle></PageDrawerHeader>
        <PageDrawerBody>
          <form id={formId} action={action} className="grid gap-3">
            <input type="hidden" name="organizationId" value={organizationId} />
            <input type="hidden" name="revisionId" value={versionId} />
            <input type="hidden" name="operation" value="create" />
            <FormField id={`${formId}-recipient`} label="Who is it for?" optional hint="They see this name and can approve the version or ask for changes.">
              {(control) => <TextInput {...control} name="recipient" defaultValue={clientName ?? ''} maxLength={200} />}
            </FormField>
            <FormError>{state.error}</FormError>
            <div><Button size="small" disabled={pending || dirty}>{pending ? 'Creating…' : `Create link to version ${versionNumber}`}</Button></div>
            {dirty ? <p className="text-xs text-muted">Save your changes to share them.</p> : null}
          </form>
          {shares.length ? (
            <DividedList className="mt-4 border-t border-border" aria-label="Links">
              {shares.map((share) => <Link key={share.id} organizationId={organizationId} timezone={timezone} share={share} versionId={versionId} versionNumber={versionNumber} origin={origin} dirty={dirty} />)}
            </DividedList>
          ) : null}
        </PageDrawerBody>
      </PageDrawerContent>
    </PageDrawer>
  );
}
