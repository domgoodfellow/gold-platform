import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowUpRight, CalendarCheck, ClipboardList, FileText, Globe, Layers } from 'lucide-react';
import { WorkspaceHome } from '@/components/patterns/workspace-home';
import { NavigationList } from '@/components/navigation/navigation-list';
import { CompactEmptyState, MetricTile, OperationalPanel, PanelState } from '@/components/operational/primitives';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { ButtonLink } from '@/components/controls/button';
import { PreviewFrame } from '@/components/display/preview-frame';
import type { StudioOverview, StudioWebsiteThumbnail } from '@/lib/application/studio/studio-overview';
import { ExperienceView } from '@/features/public-site/experience-view';
import { NewFormDrawer } from './forms/new-form-drawer';
import { studioAttentionHref, studioBookingDestination } from './studio-destinations';

const VERSION_STATUS: Record<string, string> = { draft: 'Not live yet', in_review: 'In review', saved: 'Saved', published: 'Live', archived: 'Was live', discarded: 'Discarded' };

/**
 * The dashboard's picture of the website: the shown revision's home page, drawn by its experience's
 * renderer at a desktop reference width and scaled to its column, one screen tall. It is a picture —
 * inert, with no preview banner or editor controls — and Open preview beside it opens the real one.
 */
function WebsiteThumbnail({ thumbnail, title }: { thumbnail: StudioWebsiteThumbnail; title: string }) {
  const home = thumbnail.site.pages.find((page) => page.isHome) ?? thumbnail.site.pages[0];
  if (!home) return null;
  return (
    <PreviewFrame title={title} width={1440} fit="viewport" viewportHeight={900} publicDesign>
      <ExperienceView experience={thumbnail.experience} site={thumbnail.site} page={home} logoSrc={thumbnail.logoSrc} context={{ mode: 'preview', forms: thumbnail.site.forms }} />
    </PreviewFrame>
  );
}

/**
 * Studio Home (`docs/surfaces/studio.md`): four summaries, then the website beside the supporting
 * column. Each fact is stated once — the website's state in its summary, its revisions in its panel,
 * booking, branding, address and portal in their own rows — and each entry point appears once.
 * Destinations come from `studio-destinations.ts`, so a summary and an attention item that name the
 * same concern open the same place.
 */
export function StudioHome({ organizationId, timezone, capabilities, overview: data, configure }: { organizationId: string; timezone: string; capabilities: readonly string[]; overview: StudioOverview; configure?: ReactNode }) {
  const may = (capability: string) => capabilities.includes(capability);
  const mayManage = may('organization.manage'), mayEditWebsite = mayManage || may('website.edit');
  const base = `/organizations/${organizationId}`, studio = `${base}/studio`;
  const website = `${studio}/website`, forms = `${studio}/forms`, templates = `${studio}/templates`;
  const preview = data.website?.preview;
  const working = data.website?.working;
  const formatDate = (value: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));
  const websiteLabel = !data.website ? 'Restricted' : data.website.state === 'not_configured' ? 'Not created' : data.website.state === 'in_review' ? 'In review' : data.website.state === 'published' ? 'Live' : 'Not live yet';
  const booking = studioBookingDestination(organizationId, data.booking, capabilities);
  const settingsHref = (path: string) => mayManage ? `${base}/settings/${path}` : undefined;

  const panelActions = data.website && preview ? <>
    <ButtonLink tone="secondary" size="small" href={`/preview/${organizationId}/${preview.id}`} target="_blank">Open preview</ButtonLink>
    {data.publicUrl ? <ButtonLink tone="secondary" size="small" href={data.publicUrl} target="_blank" rel="noreferrer">View site <ArrowUpRight aria-hidden className="size-4" /></ButtonLink> : null}
    {mayEditWebsite ? <ButtonLink size="small" href={website}>Open editor</ButtonLink> : null}
  </> : undefined;

  const publicSurfaces = [
    { key: 'branding', title: 'Branding', value: data.brand.logoConfigured ? 'Logo added' : 'No logo', href: settingsHref('branding') },
    { key: 'address', title: 'Public address', value: data.hostname ?? 'Not set', href: settingsHref('domains') },
    { key: 'portal', title: 'Customer portal', value: data.portal.activeInviteCount ? `${data.portal.activeInviteCount} ${data.portal.activeInviteCount === 1 ? 'customer' : 'customers'} invited` : 'No active invitations', href: mayManage ? `${studio}/portal` : undefined },
  ];
  const linked = <T extends { href?: string }>(items: T[]) => items.filter((item): item is T & { href: string } => Boolean(item.href));

  return <WorkspaceHome dashboard location={{}} actions={<>{mayManage ? <NewFormDrawer organizationId={organizationId} /> : null}{configure}</>}>
    <section aria-label="Studio summary" className="@container min-w-0">
      <div className="grid grid-cols-2 gap-3 @min-[64rem]:grid-cols-4">
        <MetricTile label="Website" icon={Globe} value={websiteLabel} detail={preview ? `Version ${preview.number}` : undefined} href={data.website ? website : undefined} />
        <MetricTile label="Forms" icon={FileText} value={data.forms ? `${data.forms.total} active` : 'Restricted'} detail={data.forms ? `${data.forms.published} published · ${data.forms.withDraft} with drafts` : undefined} href={data.forms ? forms : undefined} />
        <MetricTile label="Responses" icon={ClipboardList} value={data.forms ? String(data.forms.responses) : 'Restricted'} href={data.forms ? `${forms}?sort=responses` : undefined} />
        <MetricTile label="Booking" icon={CalendarCheck} value={booking.value} detail={data.booking.publicPath ?? undefined} href={booking.href} />
      </div>
    </section>

    <div className="@container min-w-0">
      <div className="grid items-start gap-3 @min-[60rem]:grid-cols-[minmax(0,2.5fr)_minmax(16rem,1fr)]">
        <div className="grid min-w-0 gap-3">
          <OperationalPanel title="Website" action={panelActions}>
            {!data.website ? <PanelState kind="restricted">Your role cannot open the website.</PanelState>
              : preview && data.thumbnail ? <div className="@container/website">
                <div className="grid items-start gap-4 @min-[40rem]/website:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
                  <div className="w-full max-w-[26rem]"><WebsiteThumbnail thumbnail={data.thumbnail} title={`Version ${preview.number} home page`} /></div>
                  <div className="flex min-w-0 flex-col gap-3">
                    <DefinitionList>
                      <Detail label="Went live">{data.website.publishedAt ? formatDate(data.website.publishedAt) : 'Not yet'}</Detail>
                      <Detail label="Newer version">{working ? `Version ${working.number}${working.status === 'in_review' ? ' · In review' : ''}` : 'None'}</Detail>
                    </DefinitionList>
                    <ButtonLink tone="text" size="small" className="w-fit" href={`${website}?panel=history`}>Versions</ButtonLink>
                  </div>
                </div>
              </div>
              : <PanelState kind="not-configured" action={mayManage ? <ButtonLink size="small" href={website}>Create website</ButtonLink> : undefined}>No website yet.</PanelState>}
          </OperationalPanel>

          {data.clientWebsites.length ? <OperationalPanel title="Client websites" count={data.clientWebsites.length}>
            <ul className="divide-y divide-border">{data.clientWebsites.map((site) => <li key={site.siteId}><Link href={`${website}?site=${site.siteId}`} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm hover:text-accent-text">
              <span className="font-medium">{site.name}</span>
              <span className="text-xs text-muted">Version {site.versionNumber}{site.response && site.answeredVersionNumber === site.versionNumber ? site.response === 'approved' ? ', approved' : ', changes asked for' : site.status === 'in_review' ? ', in review' : ''}</span>
            </Link></li>)}</ul>
          </OperationalPanel> : null}

          <div className="@container min-w-0">
            <div className="grid items-start gap-3 @min-[48rem]:grid-cols-2">
              <OperationalPanel title="Forms & content" href={data.forms ? forms : undefined}>
                {data.formPreview.length ? <ul className="divide-y divide-border">{data.formPreview.map((form) => <li key={form.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                  <span className="min-w-0"><Link href={`${forms}/${form.id}`} className="font-medium hover:underline">{form.name}</Link>
                    <span className="block text-xs text-muted">{form.archived ? 'Archived' : form.publishedRevisionNumber ? `Published · Revision ${form.publishedRevisionNumber}${form.hasDraft ? ' · Draft in progress' : ''}` : 'Draft'}</span></span>
                  <Link href={`${forms}/${form.id}/submissions`} className="text-xs text-accent-text hover:underline">{form.submissionCount} responses</Link>
                </li>)}</ul> : <CompactEmptyState kind={data.forms ? 'empty' : 'restricted'}>{data.forms ? 'No forms yet.' : 'Your role cannot manage forms.'}</CompactEmptyState>}
              </OperationalPanel>
              <OperationalPanel title="Recent submissions" href={data.forms ? `${forms}?sort=responses` : undefined}>
                {data.recentResponses.length ? <ul className="divide-y divide-border">{data.recentResponses.map((response) => <li key={response.id}><Link href={`${forms}/${response.form_id}/submissions?submission=${response.id}`} className="flex items-center justify-between gap-3 py-2.5 text-sm hover:text-accent-text">
                  <span className="min-w-0">{response.form_name}<span className="ml-2 text-xs text-muted">{response.source}</span></span>
                  <time className="shrink-0 text-xs text-muted" dateTime={response.submitted_at}>{formatDate(response.submitted_at)}</time>
                </Link></li>)}</ul> : <CompactEmptyState kind={data.forms ? 'empty' : 'restricted'}>{data.forms ? 'No submissions yet.' : 'Response access is restricted.'}</CompactEmptyState>}
              </OperationalPanel>
            </div>
          </div>

          {mayManage ? <OperationalPanel title="Templates" href={templates}>
            <div className="@container"><NavigationList label="Templates" density="compact" className="@min-[40rem]:grid-cols-3" items={[
              { key: 'website', title: 'Website starters', href: `${templates}?kind=website`, icon: <Layers /> },
              { key: 'pages', title: 'Pages & sections', href: `${templates}?kind=pages`, icon: <Layers /> },
              { key: 'forms', title: 'Form templates', href: `${templates}?kind=forms`, icon: <Layers /> },
            ]} /></div>
          </OperationalPanel> : null}
        </div>

        <aside aria-label="Publishing and public surfaces" className="grid min-w-0 gap-3">
          <OperationalPanel title="Needs attention" count={data.attention.length || undefined}>
            {data.attention.length ? <NavigationList label="Studio needs attention" density="compact" items={data.attention.map(item => ({ key: item.key, title: item.label, href: studioAttentionHref(organizationId, item.key, data.booking, capabilities) ?? studio, icon: <span className="block size-1.5 rounded-full bg-warning" /> }))} />
              : <CompactEmptyState>Nothing needs attention.</CompactEmptyState>}
          </OperationalPanel>
          {data.suggestions.length && mayManage ? <OperationalPanel title="Suggestions">
            <NavigationList label="Studio suggestions" density="compact" items={linked(data.suggestions.map(item => ({ key: item.key, title: item.label, href: studioAttentionHref(organizationId, item.key, data.booking, capabilities) })))} />
          </OperationalPanel> : null}
          <OperationalPanel title="Public surfaces">
            <DefinitionList className="sm:grid-cols-[minmax(7rem,auto)_1fr]">
              {publicSurfaces.map(surface => <Detail key={surface.key} label={surface.title}>{surface.href ? <Link href={surface.href} className="break-all hover:underline">{surface.value}</Link> : <span className="break-all">{surface.value}</span>}</Detail>)}
            </DefinitionList>
          </OperationalPanel>
          <OperationalPanel title="Recent activity">
            {data.recentPublishing.length ? <ul className="divide-y divide-border">{data.recentPublishing.map((revision) => <li key={revision.id}><Link href={`/preview/${organizationId}/${revision.id}`} target="_blank" className="flex items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0 hover:text-accent-text"><span>Website version {revision.number}</span><Badge>{VERSION_STATUS[revision.status] ?? 'Draft'}</Badge></Link></li>)}</ul>
              : <CompactEmptyState>No website revisions yet.</CompactEmptyState>}
          </OperationalPanel>
        </aside>
      </div>
    </div>
  </WorkspaceHome>;
}
