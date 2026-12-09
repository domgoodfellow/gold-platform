import { platformParams, requirePlatformArea, requirePlatformScope } from '@/lib/route/platform';
import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import Link from 'next/link';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { ButtonLink } from '@/components/controls/button';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { getDb } from '@/lib/db/server';
import { listCatalogFeatures, listCatalogModules, listCatalogProducts, type CatalogProduct } from '@/lib/domain/catalogue/catalogue';
import { listPlanProductGrantsForPlans, listPlans } from '@/lib/domain/catalogue/plans';
import { RegistryViews } from '@/features/administration/catalog/registry-views';

export const dynamic = 'force-dynamic';

const KIND_LABEL: Record<CatalogProduct['kind'], string> = { product: 'Product', workspace: 'Shared workspace', operator: 'GildOps operations' };

/**
 * Developer → Products: the Product → Module → Feature registry — what exists, how far each is built
 * and which plans switch it on. Technical definitions only (ADR-062): what a plan costs is GildOps'
 * Finance, linked for a member who prices there; which starting templates are offered is
 * Administration's.
 */
export default async function ProductRegistryPage({ params }: PageProps<'/organizations/[organizationId]/administration/developer/products'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.developer');
  const { organization } = await requirePlatformScope(goldId);
  const mayOpenPlans = organization.capabilities.includes('price.manage');
  const db = await getDb();
  const [products, modules, features, plans] = await Promise.all([listCatalogProducts(db), listCatalogModules(db), listCatalogFeatures(db), listPlans(db)]);

  const productOfModule = new Map(modules.map((catalogModule) => [catalogModule.id, catalogModule.productId]));
  const counts = new Map<string, { modules: number; features: number; available: number }>();
  const entry = (productId: string) => counts.get(productId) ?? counts.set(productId, { modules: 0, features: 0, available: 0 }).get(productId)!;
  for (const catalogModule of modules) entry(catalogModule.productId).modules += 1;
  for (const feature of features) {
    const productId = productOfModule.get(feature.moduleId);
    if (!productId) continue;
    entry(productId).features += 1;
    if (feature.implementationState === 'available') entry(productId).available += 1;
  }
  // Plans that grant the whole Product; module and feature grants show on its record.
  const grants = await listPlanProductGrantsForPlans(db, plans.map((plan) => plan.id));
  const plansByProduct = new Map<string, Set<string>>();
  for (const grant of grants) plansByProduct.set(grant.productKey, (plansByProduct.get(grant.productKey) ?? new Set()).add(grant.planId));

  return (
    <AppPage>
      <PageHeader
        title="Products"
        crumbs={platformAncestry(goldId, 'products')}
        actions={mayOpenPlans ? <ButtonLink href={`/organizations/${goldId}/finance/catalog`} tone="secondary" size="small">Plans</ButtonLink> : null}
      />
      <RegistryViews goldId={goldId} current="products" />
      <DataTable
        rows={products}
        rowKey={(product) => product.id}
        empty="No products are registered."
        columns={[
          {
            key: 'product',
            header: 'Product',
            emphasis: 'primary',
            cell: (product) => (
              <Link href={platformHref(goldId, `developer/products/${product.key}`)} className="font-medium underline-offset-4 hover:underline">
                {product.label}
              </Link>
            ),
          },
          { key: 'kind', header: 'Kind', cell: (product) => KIND_LABEL[product.kind] },
          { key: 'lifecycle', header: 'Lifecycle', cell: (product) => <Badge tone={product.lifecycle === 'stable' ? 'success' : 'neutral'}>{product.lifecycle}</Badge> },
          { key: 'modules', header: 'Modules', numeric: true, cell: (product) => counts.get(product.id)?.modules ?? 0 },
          { key: 'features', header: 'Features', numeric: true, cell: (product) => counts.get(product.id)?.features ?? 0 },
          {
            key: 'built',
            header: 'Built',
            numeric: true,
            cell: (product) => {
              const count = counts.get(product.id);
              return count && count.features > 0 ? `${Math.round((count.available / count.features) * 100)}%` : '—';
            },
          },
          { key: 'plans', header: 'Plans', numeric: true, cell: (product) => plansByProduct.get(product.key)?.size ?? 0 },
        ]}
      />
    </AppPage>
  );
}
