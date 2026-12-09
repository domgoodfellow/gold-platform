import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import Link from 'next/link';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { DataTable } from '@/components/display/table';
import { Badge } from '@/components/display/data';
import { getDb } from '@/lib/db/server';
import { listProducts, productKeyToUrlSegment } from '@/lib/domain/commercial/catalogue';
import { RegistryViews } from '@/features/administration/catalog/registry-views';

export default async function LegacyLineItemsPage({ params }: PageProps<'/organizations/[organizationId]/administration/developer/products/line-items'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.developer');
  const db = await getDb();
  const products = await listProducts(db);

  return (
    <AppPage>
      <PageHeader title="Legacy line items" crumbs={[...platformAncestry(goldId, 'products'), { label: 'Products', href: platformHref(goldId, 'developer/products') }]} />
      <RegistryViews goldId={goldId} current="line-items" />

      <div>
        <DataTable
          rows={products}
          rowKey={(product) => product.key}
          empty="No legacy items recorded."
          columns={[
            {
              key: 'label',
              header: 'Item',
              emphasis: 'primary',
              cell: (product) => (
                <div>
                  <Link
                    href={platformHref(goldId, `developer/products/line-items/${productKeyToUrlSegment(product.key)}`)}
                    className="font-medium underline underline-offset-4"
                  >
                    {product.label}
                  </Link>
                  <span className="block max-w-md text-xs text-muted-foreground">
                    {product.description || product.key}
                  </span>
                </div>
              ),
            },
            { key: 'kind', header: 'Kind', cell: (product) => product.kind },
            {
              key: 'module',
              header: 'Linked module',
              cell: (product) =>
                product.moduleKey ? (
                  <Link className="underline underline-offset-4" href={platformHref(goldId, 'developer/products/modules')}>
                    {product.moduleKey}
                  </Link>
                ) : (
                  '—'
                ),
            },
            {
              key: 'state',
              header: 'Sale state',
              cell: (product) => (
                <Badge tone={product.saleStatus === 'active' ? 'success' : 'neutral'}>
                  {product.saleStatus}
                </Badge>
              ),
            },
          ]}
        />
      </div>
    </AppPage>
  );
}
