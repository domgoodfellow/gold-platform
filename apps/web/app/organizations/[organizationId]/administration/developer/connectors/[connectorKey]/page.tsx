import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { DividedList, SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { Hint } from '@/components/controls/inputs';
import { getDb } from '@/lib/db/server';
import { connectorLogoUrl, getConnector } from '@/lib/domain/integrations/connectors';
import { loadConnectorReadinessDetail } from '@/lib/domain/integrations/readiness';
import { ConnectorIcon, isBuiltInConnector } from '@/features/integrations/catalogue/connector-icon';
import { AppFeatureControls, AppForm, ConnectorForm, EditAppSheet, LogoForm, RemoveAppButton } from '@/features/administration/integrations/connector-form';
import { listCatalogFeatures, listCatalogModules } from '@/lib/domain/catalogue/catalogue';
import { ConnectorRuntime } from '@/features/administration/integrations/connector-readiness';
import { ImplementationStateBadge } from '@/features/catalogue/implementation-state';

export const dynamic = 'force-dynamic';

export default async function ConnectorPage({ params }: PageProps<'/organizations/[organizationId]/administration/developer/connectors/[connectorKey]'>) {
  const { organizationId: goldId, connectorKey } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.developer');
  const db = await getDb();
  const connector = await getConnector(db, connectorKey);
  if (!connector) notFound();

  const [detail, features, modules] = await Promise.all([
    connector.status === 'planned' ? null : loadConnectorReadinessDetail(db, [connector.key]),
    listCatalogFeatures(db),
    listCatalogModules(db),
  ]);
  const moduleLabel = new Map(modules.map((catalogModule) => [catalogModule.id, catalogModule.label]));
  const featureOptions = features.map((feature) => ({ id: feature.id, label: feature.label, group: moduleLabel.get(feature.moduleId) ?? '' }));
  const logoUrl = connector.iconRef ? connectorLogoUrl(db, connector.iconRef) : null;

  return (
    <AppPage>
      <PageHeader
        title={connector.name}
        crumbs={[...platformAncestry(goldId, 'connectors'), { label: 'Connectors', href: platformHref(goldId, 'developer/connectors') }]}
        meta={<ConnectorIcon connector={connector} logoUrl={logoUrl} size="large" />}
      />
      <ConnectorRuntime
        connector={connector}
        readiness={detail?.byKey.get(connector.key)}
        redirectUri={detail?.redirectUri ?? null}
      />

      <Card as="section">
        <SectionHeading>Identity</SectionHeading>
        {isBuiltInConnector(connector.key) ? (
          <Hint className="mt-1 block">
            Built-in connector — shown with GildOps&apos;s own curated brand mark. There is nothing to upload here.
          </Hint>
        ) : logoUrl ? (
          // A public, unsigned URL — a logo is on a page a stranger opens.
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logoUrl} alt={`${connector.name} logo`} className="mt-2 h-12 w-auto" />
            <LogoForm connectorKey={connector.key} />
          </>
        ) : (
          <>
            <Hint className="mt-1 block">No logo yet — shown as a generic tile until one is uploaded.</Hint>
            <LogoForm connectorKey={connector.key} />
          </>
        )}
      </Card>

      <Card as="section">
        <SectionHeading>Details</SectionHeading>
        <ConnectorForm connector={connector} />
      </Card>

      <Card as="section">
        <SectionHeading>Apps inside this connector</SectionHeading>
        {connector.apps.length === 0 ? (
          <Hint className="mt-2 block">None.</Hint>
        ) : (
          <DividedList className="mt-2">
            {connector.apps.map((app) => (
              <li key={app.key} className="flex flex-col gap-1 py-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span className="font-medium">{app.name}</span>
                    {app.description ? <span className="ml-2 text-sm text-muted">{app.description}</span> : null}
                  </div>
                  <div className="flex items-start gap-2">
                    <ImplementationStateBadge state={app.implementationState} />
                    <EditAppSheet connectorKey={connector.key} app={app} />
                    <RemoveAppButton connectorKey={connector.key} appKey={app.key} appName={app.name} />
                  </div>
                </div>
                <AppFeatureControls connectorAppId={app.id} supported={app.features} features={featureOptions} />
              </li>
            ))}
          </DividedList>
        )}
        <AppForm connectorKey={connector.key} />
      </Card>
    </AppPage>
  );
}
