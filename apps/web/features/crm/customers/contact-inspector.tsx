'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Building2, CircleHelp, ExternalLink, History, Mail, PanelRight, Phone, User } from 'lucide-react';
import { Button, ButtonLink } from '@/components/controls/button';
import { useWorkspaceRail } from '@/components/panels/workspace-right-rail';
import { cx, FOCUS_RING } from '@/components/class-names';
import { StatusSummary } from '@/components/display/status-summary';
import { StatePill } from '@/components/operational/primitives';
import { PageDrawer, PageDrawerBody, PageDrawerContent, PageDrawerFooter, PageDrawerHeader, PageDrawerTitle } from '@/components/panels/page-drawer';
import { useNavigationLayout } from '@/features/shell/org-shell';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import type { InspectedContact, InspectedPart } from '@/lib/application/crm/contact-inspector';
import { CallCustomerSheet } from './customer-action-sheets';

const TYPE = { person: { label: 'Person', Icon: User }, company: { label: 'Company', Icon: Building2 }, unspecified: { label: 'Needs classification', Icon: CircleHelp } } as const;
const RELATED = 5;

/**
 * The directory's Preview control for one contact. It keeps the directory's address (search, filters,
 * sort, page) and adds the contact, so Back closes the panel and the list is as it was. Drawn only in
 * the continuous layout on this preview branch; the address itself opens the panel in any layout.
 */
export function ContactPreviewLink({ href, contactId, name }: { href: string; contactId: string; name: string }) {
  if (useNavigationLayout() !== 'continuous') return null;
  return (
    <Link href={href} scroll={false} data-inspect-contact={contactId} aria-label={`Preview ${name}`} className={cx('inline-flex min-h-9 items-center gap-1 rounded px-2 py-1 text-xs font-medium hover:bg-hover md:min-h-7', FOCUS_RING)}>
      <PanelRight aria-hidden className="size-3.5" />Preview
    </Link>
  );
}

// The directory draws a contact once per presentation (table or phone cards) and hides one; focus goes to the one shown.
const shown = (node: HTMLElement) => (typeof node.checkVisibility === 'function' ? node.checkVisibility() : node.offsetParent !== null);

/** Returns focus to the Preview control of the contact whose panel just closed, by its close control or by Back. */
export function ContactInspectorFocusReturn() {
  const open = useSearchParams().get('contact');
  const previous = useRef(open);
  useEffect(() => {
    const id = previous.current;
    previous.current = open;
    if (open || !id) return;
    // The docked rail finishes closing after the page re-renders and may move focus; re-assert briefly until it lands.
    const timers = [0, 60, 180, 400, 800].map((delay) => window.setTimeout(() => {
      const target = [...document.querySelectorAll<HTMLElement>(`[data-inspect-contact="${id}"]`)].find(shown);
      if (target && document.activeElement !== target && (document.activeElement === document.body || !document.activeElement?.closest('[role=dialog]'))) target.focus();
    }, delay));
    return () => timers.forEach((timer) => window.clearTimeout(timer));
  }, [open]);
  return null;
}

function Part<Row>({ title, part, empty, more, children }: { title: string; part: InspectedPart<Row>; empty: string; more?: { href: string; label: string }; children: (rows: Row[]) => React.ReactNode }) {
  return (
    <section aria-labelledby={`contact-inspector-${title}`} className="grid gap-2">
      <h3 id={`contact-inspector-${title}`} className="text-sm font-semibold">{title}</h3>
      {part.state === 'unavailable'
        ? <p role="status" className="text-xs text-muted">Couldn&apos;t load {title.toLowerCase()}.</p>
        : part.rows.length ? <>{children(part.rows)}{more && part.total > part.rows.length ? <Link href={more.href} className="text-xs font-medium text-accent-text hover:underline">{more.label}</Link> : null}</>
          : <p className="text-xs text-muted">{empty}</p>}
    </section>
  );
}

/**
 * One contact beside the directory, without leaving it. Read-oriented, like Finance's invoice
 * inspector: the contact record stays the authority and is linked as Open full record; Call opens the
 * same Call sheet as the record, through the same drawer system, so the telephone keeps the call
 * when the person moves on. The open state is the `?contact=` address.
 */
export function ContactInspector({ organizationId, inspected, closeHref, mayCall, timezone }: {
  organizationId: string;
  inspected: InspectedContact;
  closeHref: string;
  mayCall: boolean;
  timezone: string;
}) {
  const router = useRouter();
  const { contact } = inspected;
  const type = TYPE[contact.contactType ?? 'unspecified'] ?? TYPE.unspecified;
  const record = `/organizations/${organizationId}/crm/contacts/${contact.id}`;
  const date = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  const close = () => router.push(closeHref, { scroll: false });
  // The contact's whole history is global Activity narrowed to this contact, not a second feed.
  const { organizationActivity, openActivity } = useWorkspaceRail();
  return (
    <PageDrawer open onOpenChange={(open) => { if (!open) close(); }}>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>{contact.name}</PageDrawerTitle></PageDrawerHeader>
        <PageDrawerBody>
          <div className="flex flex-col gap-5" data-contact-inspector={contact.id}>
            <div className="grid gap-2 text-sm">
              <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {contact.archivedAt ? <StatePill tone="warning">Archived</StatePill> : null}
                <span className="inline-flex items-center gap-1.5 font-medium"><type.Icon aria-hidden className="size-4 text-muted" />{type.label}</span>
                {contact.companyId ? <Link href={`/organizations/${organizationId}/crm/contacts/${contact.companyId}`} className="inline-flex items-center gap-1.5 hover:underline"><Building2 aria-hidden className="size-4 text-muted" />{contact.companyName}</Link> : null}
              </p>
              {contact.phone ? <a href={`tel:${contact.phone}`} className="inline-flex items-center gap-1.5 hover:underline"><Phone aria-hidden className="size-4 text-muted" />{formatPhoneForDisplay(contact.phone)}</a> : null}
              {contact.email ? <a href={`mailto:${contact.email}`} className="inline-flex items-center gap-1.5 break-all hover:underline"><Mail aria-hidden className="size-4 text-muted" />{contact.email}</a> : null}
              <StatusSummary label="Classification" items={inspected.classification} />
            </div>
            <Part title="Opportunities" part={inspected.opportunities} empty="No opportunities." more={{ href: `${record}?section=sales&view=opportunities`, label: 'All opportunities' }}>
              {(rows) => <ul className="divide-y divide-border">{rows.slice(0, RELATED).map((row) => (
                <li key={row.id}><Link href={`/organizations/${organizationId}/crm/opportunities/${row.id}`} className={cx('flex items-baseline justify-between gap-3 py-2 text-sm hover:bg-hover', FOCUS_RING)}>
                  <span className="min-w-0"><span className="block truncate font-medium">{row.title}</span>{row.stage ? <span className="text-xs text-muted">{row.stage}</span> : null}</span>
                  {row.amount ? <span className="shrink-0 tabular-nums">{row.amount}</span> : null}
                </Link></li>
              ))}</ul>}
            </Part>
            {inspected.calls ? (
              <Part title="Calls" part={inspected.calls} empty="No calls.">
                {(rows) => <ul className="divide-y divide-border">{rows.map((row) => (
                  <li key={row.id}><Link href={row.href} className={cx('flex items-baseline justify-between gap-3 py-2 text-sm hover:bg-hover', FOCUS_RING)}>
                    <span>{row.label}</span><time dateTime={row.at} className="shrink-0 text-xs tabular-nums text-muted">{date(row.at)}</time>
                  </Link></li>
                ))}</ul>}
              </Part>
            ) : null}
            <Part title="Recent activity" part={inspected.activity} empty="No activity yet.">
              {(rows) => <ul className="divide-y divide-border">{rows.map((row) => {
                const body = <><span className="min-w-0 break-words">{row.description}</span><time dateTime={row.at} className="shrink-0 text-xs tabular-nums text-muted">{date(row.at)}</time></>;
                return <li key={row.id}>{row.href
                  ? <Link href={row.href} className={cx('flex items-baseline justify-between gap-3 py-2 text-sm hover:bg-hover', FOCUS_RING)}>{body}</Link>
                  : <div className="flex items-baseline justify-between gap-3 py-2 text-sm">{body}</div>}</li>;
              })}</ul>}
            </Part>
            {organizationActivity ? (
              <Button type="button" tone="text" size="small" className="justify-self-start" onClick={() => openActivity({ label: contact.name, entity: { type: 'customer', id: contact.id } })}>
                <History aria-hidden />View all activity
              </Button>
            ) : null}
          </div>
        </PageDrawerBody>
        <PageDrawerFooter>
          {mayCall ? <CallCustomerSheet organizationId={organizationId} customer={contact} /> : null}
          <ButtonLink tone="secondary" href={record}><ExternalLink aria-hidden />Open full record</ButtonLink>
        </PageDrawerFooter>
      </PageDrawerContent>
    </PageDrawer>
  );
}
