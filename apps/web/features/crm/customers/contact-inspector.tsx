'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Building2, CircleHelp, ExternalLink, PanelRight, Phone, User } from 'lucide-react';
import { Button, ButtonLink } from '@/components/controls/button';
import { useWorkspaceRail } from '@/components/panels/workspace-right-rail';
import { cx, FOCUS_RING } from '@/components/class-names';
import { StatePill } from '@/components/operational/primitives';
import { PageDrawer, PageDrawerActions, PageDrawerContent, PageDrawerView, usePageDrawerViews } from '@/components/panels/page-drawer';
import { useNavigationLayout } from '@/features/shell/org-shell';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import type { InspectedContact, InspectedPart } from '@/lib/application/crm/contact-inspector';
import { CallCustomerForm } from '@/features/communications/voice/call-customer-form';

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

/** A compact action that belongs to one section, at the trailing end of its heading. */
const SECTION_ACTION = cx('shrink-0 rounded text-xs font-medium text-accent-text hover:underline', FOCUS_RING);

/** One related section: its heading (with the section's own action at its end), then its rows, or why there are none. */
function Part<Row>({ title, part, empty, action, children }: { title: string; part: InspectedPart<Row>; empty: string; action?: React.ReactNode; children: (rows: Row[]) => React.ReactNode }) {
  return (
    <section aria-labelledby={`contact-inspector-${title}`} className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={`contact-inspector-${title}`} className="text-sm font-semibold">{title}</h3>
        {action}
      </div>
      {part.state === 'unavailable'
        ? <p role="status" className="text-xs text-muted">Couldn&apos;t load {title.toLowerCase()}.</p>
        : part.rows.length ? children(part.rows) : <p className="text-xs text-muted">{empty}</p>}
    </section>
  );
}

/** Rows in a related section: one line each, what it is at the leading edge and when (or how much) at the trailing edge. */
const ROW = cx('flex items-baseline justify-between gap-3 py-2 text-sm', FOCUS_RING);

/**
 * One contact beside the directory, without leaving it. Read-oriented, like Finance's invoice
 * inspector: the contact record stays the authority and is linked as Open full record. Call opens the
 * same call form as the record's Call drawer, one level deeper in this panel, so Back returns to the
 * contact and Close leaves both; the telephone keeps a call that has started. The open state is the
 * `?contact=` address.
 *
 * The header names the contact; the body starts with who they are as labelled rows. Type (Person,
 * Company, or Needs classification while neither is chosen) and Lifecycle (Lead, Prospect, Customer,
 * or Unclassified) are independent classifications (docs/product.md), so each keeps its own label.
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
    <PageDrawer open onOpenChange={(open) => { if (!open) close(); }} size="standard" resizable expandable phone="fullscreen" widthKey="crm.contact.preview">
      <PageDrawerContent>
        <PageDrawerView
          name="preview"
          title={contact.name}
          status={contact.archivedAt ? <StatePill tone="warning">Archived</StatePill> : null}
          footer={<PageDrawerActions
            secondary={<ButtonLink tone="secondary" href={record}><ExternalLink aria-hidden />Open full record</ButtonLink>}
            primary={mayCall ? <CallViewButton /> : null}
          />}
        >
          <div className="flex flex-col gap-(--page-gap)" data-contact-inspector={contact.id}>
            <dl aria-label="Contact details" className="grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-muted">Type</dt>
              <dd className="inline-flex min-w-0 items-center gap-1.5"><type.Icon aria-hidden className="size-4 shrink-0 text-muted" />{type.label}</dd>
              {contact.companyId ? <>
                <dt className="text-muted">Company</dt>
                <dd className="min-w-0"><Link href={`/organizations/${organizationId}/crm/contacts/${contact.companyId}`} className={cx('break-words rounded hover:underline', FOCUS_RING)}>{contact.companyName}</Link></dd>
              </> : null}
              {contact.phone ? <>
                <dt className="text-muted">Phone</dt>
                <dd className="min-w-0"><a href={`tel:${contact.phone}`} className={cx('rounded tabular-nums hover:underline', FOCUS_RING)}>{formatPhoneForDisplay(contact.phone)}</a></dd>
              </> : null}
              {contact.email ? <>
                <dt className="text-muted">Email</dt>
                <dd className="min-w-0"><a href={`mailto:${contact.email}`} className={cx('break-all rounded hover:underline', FOCUS_RING)}>{contact.email}</a></dd>
              </> : null}
              {inspected.classification.map((item) => <div key={item.label} className="contents">
                <dt className="text-muted">{item.label}</dt>
                <dd className="min-w-0">{item.value}</dd>
              </div>)}
            </dl>
            <Part title="Opportunities" part={inspected.opportunities} empty="No opportunities."
              action={inspected.opportunities.state === 'ready' && inspected.opportunities.total > inspected.opportunities.rows.length
                ? <Link href={`${record}?section=sales&view=opportunities`} className={SECTION_ACTION}>All opportunities</Link> : null}>
              {(rows) => <ul className="divide-y divide-border">{rows.slice(0, RELATED).map((row) => (
                <li key={row.id}><Link href={`/organizations/${organizationId}/crm/opportunities/${row.id}`} className={cx(ROW, 'hover:bg-hover')}>
                  <span className="min-w-0"><span className="block truncate font-medium">{row.title}</span>{row.stage ? <span className="text-xs text-muted">{row.stage}</span> : null}</span>
                  {row.amount ? <span className="shrink-0 tabular-nums">{row.amount}</span> : null}
                </Link></li>
              ))}</ul>}
            </Part>
            {inspected.calls ? (
              <Part title="Calls" part={inspected.calls} empty="No calls.">
                {(rows) => <ul className="divide-y divide-border">{rows.map((row) => (
                  <li key={row.id}><Link href={row.href} className={cx(ROW, 'hover:bg-hover')}>
                    <span className="min-w-0 break-words">{row.label}</span><time dateTime={row.at} className="shrink-0 text-xs tabular-nums text-muted">{date(row.at)}</time>
                  </Link></li>
                ))}</ul>}
              </Part>
            ) : null}
            <Part title="Recent activity" part={inspected.activity} empty="No activity yet."
              action={organizationActivity
                ? <button type="button" className={SECTION_ACTION} onClick={() => openActivity({ label: contact.name, entity: { type: 'customer', id: contact.id } })}>View all activity</button> : null}>
              {(rows) => <ul className="divide-y divide-border">{rows.map((row) => {
                const body = <><span className="min-w-0 break-words">{row.description}</span><time dateTime={row.at} className="shrink-0 text-xs tabular-nums text-muted">{date(row.at)}</time></>;
                return <li key={row.id}>{row.href
                  ? <Link href={row.href} className={cx(ROW, 'hover:bg-hover')}>{body}</Link>
                  : <div className={ROW}>{body}</div>}</li>;
              })}</ul>}
            </Part>
          </div>
        </PageDrawerView>
        {mayCall ? (
          <PageDrawerView name="call" title={`Call ${contact.name}`}>
            <CallCustomerForm organizationId={organizationId} customerId={contact.id} customerName={contact.name} phone={contact.phone} />
          </PageDrawerView>
        ) : null}
      </PageDrawerContent>
    </PageDrawer>
  );
}

/** Call goes one level deeper in the same panel, so the contact is one Back away rather than a second drawer. */
function CallViewButton() {
  const { push } = usePageDrawerViews();
  return <Button type="button" onClick={() => push('call')}><Phone aria-hidden />Call</Button>;
}
