import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowUpRight, Pencil } from 'lucide-react';
import { WorkspaceHome } from '@/components/patterns/workspace-home';
import { cx } from '@/components/class-names';
import { OperationalPanel, PanelState } from '@/components/operational/primitives';
import { ButtonLink } from '@/components/controls/button';
import { PreviewFrame } from '@/components/display/preview-frame';
import type { StudioOverview, StudioWebsiteThumbnail } from '@/lib/application/studio/studio-overview';
import { ExperienceView } from '@/features/public-site/experience-view';
import { AppPicture, BookingPicture, BrandMark, PortalPicture } from '@/features/branding/brand-preview';
import { brandStyleProperties } from '@/features/branding/brand-style';
import { NewFormDrawer } from './forms/new-form-drawer';
import { studioAttentionHref, studioBookingDestination } from './studio-destinations';

/**
 * The dashboard's picture of the website: the shown revision's home page, drawn by its experience's
 * renderer at a desktop reference width and scaled to its column, one screen tall. It is a picture —
 * inert, with no preview banner or editor controls — and Open preview beside it opens the real one.
 */
function WebsiteThumbnail({ thumbnail, title }: { thumbnail: StudioWebsiteThumbnail; title: string }) {
  const home = thumbnail.site.pages.find((page) => page.isHome) ?? thumbnail.site.pages[0];
  if (!home) return null;
  return (
    <PreviewFrame title={title} width={1440} fit="viewport" viewportHeight={800} publicDesign>
      <ExperienceView experience={thumbnail.experience} site={thumbnail.site} page={home} logoSrc={thumbnail.logoSrc} context={{ mode: 'preview', forms: thumbnail.site.forms }} />
    </PreviewFrame>
  );
}

/** One thing this business makes for people to look at: a picture of it, how it stands, and the way in. */
function SurfaceCard({ title, status, href, children }: { title: string; status: string; href?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="group relative min-w-0 overflow-hidden rounded-lg border border-border bg-surface has-[a:hover]:border-foreground/40">
      <div className="border-b border-border bg-secondary p-3">{children}</div>
      <div className="flex items-start justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold">{href ? <Link href={href} className="after:absolute after:inset-0">{title}</Link> : title}</h2>
          <p className="mt-0.5 text-xs text-muted">{status}</p>
        </div>
        {href ? <Pencil aria-hidden className="mt-0.5 size-4 shrink-0 text-muted group-hover:text-foreground" /> : null}
      </div>
    </section>
  );
}

/**
 * Studio Home (`docs/surfaces/studio.md`): what this business shows people, as pictures — its website
 * first, then its app, its customer portal and its booking page — beside what needs doing and its forms.
 * Each fact is stated once and each entry point appears once, and nothing empty holds a panel open.
 * Destinations come from `studio-destinations.ts`, so a picture and an attention item that name the
 * same concern open the same place.
 */
export function StudioHome({ organizationId, organizationName, timezone, capabilities, overview: data, configure }: { organizationId: string; organizationName: string; timezone: string; capabilities: readonly string[]; overview: StudioOverview; configure?: ReactNode }) {
  const may = (capability: string) => capabilities.includes(capability);
  const mayManage = may('organization.manage'), mayEditWebsite = mayManage || may('website.edit');
  const base = `/organizations/${organizationId}`, studio = `${base}/studio`;
  const website = `${studio}/website`, forms = `${studio}/forms`;
  const preview = data.website?.preview;
  const working = data.website?.working;
  const formatDate = (value: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
  const booking = studioBookingDestination(organizationId, data.booking, capabilities);
  const brand = brandStyleProperties(data.brand, 'both');
  const mark = <BrandMark logoUrl={data.logoSrc} name={organizationName} />;
  const picture = (title: string, children: ReactNode, width = 760) => <PreviewFrame title={title} width={width} fit="viewport" viewportHeight={Math.round(width * 0.62)}>{children}</PreviewFrame>;
  const branded = (children: ReactNode) => <div data-brand="" data-public-design="" style={brand}>{children}</div>;
  const invited = data.portal.activeInviteCount;

  const panelActions = data.website && preview ? <>
    {data.publicUrl ? <ButtonLink tone="secondary" size="small" href={data.publicUrl} target="_blank" rel="noreferrer">View site <ArrowUpRight aria-hidden className="size-4" /></ButtonLink>
      : <ButtonLink tone="secondary" size="small" href={`/preview/${organizationId}/${preview.id}`} target="_blank">Open preview</ButtonLink>}
    {mayEditWebsite ? <ButtonLink size="small" href={website}>Edit website</ButtonLink> : null}
  </> : undefined;
  const todo = [
    ...data.attention.map((item) => ({ ...item, urgent: true })),
    ...(mayManage ? data.suggestions.map((item) => ({ ...item, urgent: false })) : []),
  ].map((item) => ({ ...item, href: studioAttentionHref(organizationId, item.key, data.booking, capabilities) ?? (item.urgent ? studio : undefined) })).filter((item): item is typeof item & { href: string } => Boolean(item.href));

  return <WorkspaceHome dashboard location={{}} actions={configure}>
    <div className="@container min-w-0 [--dashboard-panel-min-height:0]">
      <div className="grid items-start gap-4 @min-[60rem]:grid-cols-[minmax(0,2.6fr)_minmax(17rem,1fr)]">
        <div className="grid min-w-0 gap-4">
          <OperationalPanel title="Website" action={panelActions}>
            {!data.website ? <PanelState kind="restricted">Your role cannot open the website.</PanelState>
              : preview && data.thumbnail ? <div className="grid gap-3">
                <WebsiteThumbnail thumbnail={data.thumbnail} title={`Version ${preview.number} home page`} />
                <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                  <span className="flex items-center gap-2"><span aria-hidden className={cx('size-2 rounded-full', data.website.publishedAt ? 'bg-success' : 'bg-warning')} />{data.website.publishedAt ? `Version ${preview.number} went live ${formatDate(data.website.publishedAt)}` : `Version ${preview.number} is not live yet`}</span>
                  {data.publicUrl ? <span className="text-muted">{data.hostname}</span> : mayManage ? <Link href={`${base}/settings/domains`} className="text-muted underline underline-offset-4 hover:text-foreground">{data.hostname ?? 'Add a public address'}</Link> : null}
                  <Link href={`${website}?panel=history`} className="ml-auto text-muted underline underline-offset-4 hover:text-foreground">{working && working.id !== preview.id ? `Version ${working.number} is newer` : 'Versions'}</Link>
                </p>
              </div>
              : <PanelState kind="not-configured" action={mayManage ? <ButtonLink size="small" href={website}>Create website</ButtonLink> : undefined}>No website yet.</PanelState>}
          </OperationalPanel>

          <div className="@container min-w-0">
            <div className="grid gap-4 @min-[40rem]:grid-cols-3">
              <SurfaceCard title="App & brand" href={mayManage ? `${studio}/app` : undefined} status={data.brand.accent || data.brand.logoPath ? data.brand.logoPath ? 'Your logo and look' : 'Your colours, no logo yet' : 'The standard look'}>
                {picture('App', <AppPicture name={organizationName} mark={mark} style={data.appStyle} brand={brand} />, 860)}
              </SurfaceCard>
              <SurfaceCard title="Customer portal" href={mayManage ? `${studio}/portal` : undefined} status={`${data.portal.published ? 'Your pages' : 'The standard pages'}${invited ? `, ${invited} ${invited === 1 ? 'customer' : 'customers'} invited` : ''}`}>
                {picture('Customer portal', branded(<PortalPicture name={organizationName} mark={mark} content={data.portal.content} />))}
              </SurfaceCard>
              <SurfaceCard title="Booking page" href={booking.href} status={booking.value}>
                {picture('Booking page', branded(<BookingPicture name={organizationName} mark={mark} />))}
              </SurfaceCard>
            </div>
          </div>

          {data.clientWebsites.length ? <OperationalPanel title="Client websites" count={data.clientWebsites.length}>
            <ul className="divide-y divide-border">{data.clientWebsites.map((site) => <li key={site.siteId}><Link href={`${website}?site=${site.siteId}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm hover:text-accent-text">
              <span className="font-medium">{site.name}</span>
              <span className="text-xs text-muted">Version {site.versionNumber}{site.response && site.answeredVersionNumber === site.versionNumber ? site.response === 'approved' ? ', approved' : ', changes asked for' : site.status === 'in_review' ? ', in review' : ''}</span>
            </Link></li>)}</ul>
          </OperationalPanel> : null}
        </div>

        <aside aria-label="What to do, and forms" className="grid min-w-0 gap-4">
          <OperationalPanel title="To do" count={todo.length || undefined}>
            {todo.length ? <ul className="-my-2.5 divide-y divide-border">{todo.map((item) => <li key={item.key}><Link href={item.href} className="flex items-start gap-3 py-2.5 text-sm hover:text-accent-text">
              <span aria-hidden className={cx('mt-1.5 size-2 shrink-0 rounded-full', item.urgent ? 'bg-warning' : 'border border-muted')} />
              <span>{item.label}</span>
            </Link></li>)}</ul> : <p className="text-sm text-muted">Nothing to do.</p>}
          </OperationalPanel>

          <OperationalPanel title="Forms" href={data.formPreview.length ? forms : undefined} action={mayManage ? <NewFormDrawer organizationId={organizationId} triggerTone="secondary" triggerSize="small" /> : undefined}>
            {data.formPreview.length ? <ul className="-my-2.5 divide-y divide-border">{data.formPreview.map((form) => <li key={form.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
              <span className="min-w-0"><Link href={`${forms}/${form.id}`} className="font-medium hover:underline">{form.name}</Link>
                <span className="block text-xs text-muted">{form.archived ? 'Archived' : form.publishedRevisionNumber ? form.hasDraft ? 'Live, with unpublished changes' : 'Live' : 'Not published'}</span></span>
              <Link href={`${forms}/${form.id}/submissions`} className="shrink-0 text-xs text-accent-text hover:underline">{form.submissionCount} {form.submissionCount === 1 ? 'response' : 'responses'}</Link>
            </li>)}</ul> : <p className="text-sm text-muted">{data.forms ? 'No forms yet.' : 'Your role cannot manage forms.'}</p>}
          </OperationalPanel>

          {data.recentResponses.length ? <OperationalPanel title="Latest responses" href={`${forms}?sort=responses`}>
            <ul className="-my-2.5 divide-y divide-border">{data.recentResponses.map((response) => <li key={response.id}><Link href={`${forms}/${response.form_id}/submissions?submission=${response.id}`} className="flex items-start justify-between gap-3 py-2.5 text-sm hover:text-accent-text">
              <span className="min-w-0">{response.form_name}<span className="block text-xs text-muted">{response.source}</span></span>
              <time className="shrink-0 text-xs text-muted" dateTime={response.submitted_at}>{formatDate(response.submitted_at)}</time>
            </Link></li>)}</ul>
          </OperationalPanel> : null}
        </aside>
      </div>
    </div>
  </WorkspaceHome>;
}
