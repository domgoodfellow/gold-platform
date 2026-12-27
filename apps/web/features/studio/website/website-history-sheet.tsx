'use client';

import { useActionState, useEffect, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { toast } from 'sonner';
import { cx, FOCUS_RING } from '@/components/class-names';
import { Button, ButtonLink } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { Checkbox } from '@/components/ui/checkbox';
import { ErrorText, TextInput } from '@/components/controls/inputs';
import { DividedList } from '@/components/surfaces/section';
import { StatePill } from '@/components/operational/primitives';
import {
  PageDrawer,
  PageDrawerContent,
  PageDrawerHeader,
  PageDrawerTitle,
  PageDrawerTrigger,
} from '@/components/panels/page-drawer';
import type { RevisionHistoryEntry } from '@/lib/domain/public-site/public-site';
import { createDraftAction, nameVersionAction, type WebsiteActionState } from '@/features/studio/website/actions';

/** In the business's own time zone, so the server and the browser write the same words. */
const formatWhen = (value: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));

const INITIAL: WebsiteActionState = { error: null };

/** What each version is now, for someone reading the list. The newest and the live one say so themselves. */
const STANDING: Partial<Record<RevisionHistoryEntry['status'], string>> = { in_review: 'In review', archived: 'Was live', discarded: 'Discarded' };

function Version({ organizationId, timezone, version, current, live, dirty, openAction, opening }: {
  organizationId: string; timezone: string; version: RevisionHistoryEntry; current: boolean; live: boolean; dirty: boolean;
  openAction: (formData: FormData) => void; opening: boolean;
}) {
  const [naming, setNaming] = useState(false);
  const [nameState, nameAction, savingName] = useActionState(nameVersionAction, INITIAL);
  const [processed, setProcessed] = useState(nameState);
  if (nameState !== processed) { setProcessed(nameState); if (nameState.success) setNaming(false); }
  const formId = `open-version-${version.id}`;
  return (
    <li className="grid gap-1 py-3" aria-current={current ? 'true' : undefined}>
      <div className="flex justify-between gap-3">
        <span className="flex min-w-0 items-center gap-2 font-medium"><span className="truncate">{version.name ?? `Version ${version.number}`}</span>{live ? <StatePill tone="success">Live</StatePill> : null}{current ? <StatePill tone="neutral">On screen</StatePill> : null}</span>
        <span className="shrink-0 text-muted">{version.name ? `Version ${version.number}` : ''}{version.name && STANDING[version.status] ? ' · ' : ''}{STANDING[version.status] ?? ''}</span>
      </div>
      <span className="text-xs text-subtle">
        {version.createdSource === 'migration' ? 'Saved by a GildOps release' : version.savedBy ? `Saved by ${version.savedBy}` : 'Saved in Studio'}, {formatWhen(version.updatedAt ?? version.createdAt, timezone)}
      </span>
      {version.publishedAt ? <span className="text-xs text-subtle">Went live {formatWhen(version.publishedAt, timezone)}{version.archivedAt ? `, replaced ${formatWhen(version.archivedAt, timezone)}` : ''}</span> : null}
      {naming ? (
        <form action={nameAction} className="flex items-center gap-2 pt-1">
          <input type="hidden" name="organizationId" value={organizationId} />
          <input type="hidden" name="revisionId" value={version.id} />
          <TextInput name="name" defaultValue={version.name ?? ''} maxLength={80} autoFocus aria-label={`Name for version ${version.number}`} />
          <Button size="small" disabled={savingName}>Save name</Button>
          <Button type="button" tone="text" size="small" onClick={() => setNaming(false)}>Cancel</Button>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2 pt-1">
          {current ? null : (
            <>
              <form id={formId} action={openAction}>
                <input type="hidden" name="organizationId" value={organizationId} />
                <input type="hidden" name="fromRevisionId" value={version.id} />
                {dirty ? null : <Button tone="secondary" size="small" disabled={opening} aria-label={`Open version ${version.number}`}>Open</Button>}
              </form>
              {dirty ? <ConfirmSubmit formId={formId} label="Open" ariaLabel={`Open version ${version.number}`} confirmLabel={`Open version ${version.number}`} description="Your unsaved changes will be lost. Save first to keep them as a version." tone="secondary" size="small" pending={opening} /> : null}
            </>
          )}
          <ButtonLink tone="secondary" size="small" href={`/preview/${organizationId}/${version.id}`} target="_blank" aria-label={`View version ${version.number}`}>View</ButtonLink>
          <Button type="button" tone="text" size="small" onClick={() => setNaming(true)} aria-label={`${version.name ? 'Rename' : 'Name'} version ${version.number}`}>{version.name ? 'Rename' : 'Name'}</Button>
        </div>
      )}
      <ErrorText>{nameState.error}</ErrorText>
    </li>
  );
}

/**
 * Every version of the whole website, newest first, with the live one and the one on screen named.
 * Opening one makes a copy of it the newest version, so nothing already saved is rewritten or lost.
 * Opening history, or a version's preview from it, changes nothing.
 *
 * `open`/`onOpenChange` let the workbench open it from a link (`?panel=history`).
 */
export function WebsiteHistorySheet({ organizationId, timezone, history, currentId, publishedId, dirty, open, onOpenChange, children }: {
  organizationId: string;
  timezone: string;
  history: RevisionHistoryEntry[];
  currentId: string;
  publishedId: string | null;
  /** Unsaved changes on screen, which opening another version would lose. */
  dirty: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The version on screen, in words: what opens the list. */
  children: ReactNode;
}) {
  const [state, action, pending] = useActionState(createDraftAction, INITIAL);
  const [notable, setNotable] = useState(false);
  useEffect(() => { if (state.success) toast.success(state.success); }, [state]);
  const shown = notable ? history.filter((version) => version.name || version.publishedAt || version.id === currentId) : history;
  return (
    <PageDrawer widthKey="studio.website.revision-history" open={open} onOpenChange={onOpenChange}>
      <PageDrawerTrigger asChild>
        <button type="button" title="All versions" className={cx('-mx-1.5 flex min-w-0 items-center gap-1 rounded-md px-1.5 text-left text-sm font-medium hover:bg-hover', FOCUS_RING)}>{children}<ChevronDown aria-hidden className="size-4 shrink-0 text-muted" /></button>
      </PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader>
          <PageDrawerTitle>Versions</PageDrawerTitle>
        </PageDrawerHeader>
        <ErrorText>{state.error}</ErrorText>
        <label className="flex items-center gap-2 text-sm"><Checkbox checked={notable} onCheckedChange={(checked) => setNotable(checked === true)} />Only named and live versions</label>
        <DividedList className="text-sm" aria-label="Versions">
          {shown.map((version) => (
            <Version key={version.id} organizationId={organizationId} timezone={timezone} version={version} current={version.id === currentId} live={version.id === publishedId} dirty={dirty} openAction={action} opening={pending} />
          ))}
        </DividedList>
      </PageDrawerContent>
    </PageDrawer>
  );
}
