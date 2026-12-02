import Link from 'next/link';
import { platformAncestry, platformHref } from '@/lib/platform-navigation';
import { WorkspaceHome } from '@/components/patterns/workspace-home';
import { SectionHeading } from '@/components/surfaces/section';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { Widget, WidgetGrid } from '@/components/display/widget';
import type { PlatformOverview as PlatformOverviewData } from '@/lib/application/platform/platform-overview';
import type { PlatformDestination } from '@/lib/platform-navigation';

/**
 * Administration's Dashboard. Authorized areas are always present; the health projection is
 * optional and never grants links into a different permission scope.
 */
export function PlatformOverview({
  goldId,
  summary,
  destinations,
}: { goldId: string; summary: PlatformOverviewData | null; destinations: PlatformDestination[] }) {
  const mayOpen = (path: string) => destinations.some((destination) => destination.path === path);
  const { organizations, failures, catalogue } = summary ?? {};
  const totalFailures = failures ? failures.operational + failures.providerReconciliation : 0;

  return (
    <WorkspaceHome title="Dashboard" crumbs={platformAncestry(goldId, 'overview')}>
      <section aria-label="Administration areas">
        <DataTable rows={destinations} rowKey={(destination) => destination.key} empty="No administration areas are available."
          columns={[{ key: 'area', header: 'Area', emphasis: 'primary', cell: (destination) => (
            <Link href={platformHref(goldId, destination.path)} className="font-medium underline underline-offset-4">{destination.label}</Link>
          ) }]} />
      </section>
      {organizations && catalogue && failures ? <>
      <WidgetGrid>
        <Widget
          title="Organizations"
          value={organizations.total}
          note={organizations.total === 0 ? undefined : `${organizations.live} live · ${organizations.settingUp} setting up`}
          href={mayOpen('organizations') ? platformHref(goldId, 'organizations') : undefined}
        />
        <Widget
          title="Attention"
          value={totalFailures}
          note={totalFailures === 0 ? 'Nothing needs attention.' : `${failures.operational} operational · ${failures.providerReconciliation} provider reconciliation`}
          href={platformHref(goldId, 'failures')}
        />
        <Widget
          title="Catalog"
          value={catalogue.products}
          note={`Sellable products · ${catalogue.meters} meter${catalogue.meters === 1 ? '' : 's'} defined`}
          href={mayOpen('catalog') ? platformHref(goldId, 'catalog') : undefined}
        />
      </WidgetGrid>

      <section>
        <SectionHeading>Recently provisioned</SectionHeading>
        <div className="mt-3">
          <DataTable
            rows={organizations.recent}
            rowKey={(tenant) => tenant.id}
            empty="No organization has been provisioned."
            columns={[
              {
                key: 'name',
                header: 'Organization',
                emphasis: 'primary',
                cell: (tenant) => (
                  mayOpen('organizations') ? <Link className="font-medium underline underline-offset-4" href={platformHref(goldId, `organizations/${tenant.id}`)}>
                    {tenant.name}
                  </Link> : tenant.name
                ),
              },
              {
                key: 'lifecycle',
                header: 'Lifecycle',
                cell: (tenant) => <Badge>{tenant.operationalState === 'live' ? 'Live' : 'Setting up'}</Badge>,
              },
              {
                key: 'currency',
                header: 'Currency / timezone',
                visibility: 'card-only',
                cell: (tenant) => `${tenant.currency || '—'} · ${tenant.timezone}`,
              },
              {
                key: 'activity',
                header: 'Last activity',
                cell: (tenant) => (tenant.lastActivityAt ? new Date(tenant.lastActivityAt).toLocaleString('en-CA', { timeZone: tenant.timezone }) : 'Nothing yet'),
              },
            ]}
          />
        </div>
      </section>
      </> : null}
    </WorkspaceHome>
  );
}
