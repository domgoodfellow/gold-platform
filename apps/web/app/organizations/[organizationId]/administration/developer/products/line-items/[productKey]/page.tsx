import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { platformAncestry, platformHref } from '@/lib/navigation/administration';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { RecordHeader } from '@/components/headers/record-header';
import { DefinitionList, Detail } from '@/components/display/data';
import { SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { getDb } from '@/lib/db/server';
import { getProduct, productKeyFromUrlSegment } from '@/lib/domain/commercial/catalogue';
import { ProductForm } from '@/features/administration/catalog/product-form';

export default async function ProductPage({
  params,
}: PageProps<'/organizations/[organizationId]/administration/developer/products/line-items/[productKey]'>) {
  const { organizationId: goldId, productKey } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.developer');
  const db = await getDb();

  const product = await getProduct(db, productKeyFromUrlSegment(productKey));
  if (!product) {
    notFound();
  }

  return (
    <AppPage width="form">
      <RecordHeader
        title={product.label}
        crumbs={[
          ...platformAncestry(goldId, 'products'),
          { label: 'Products', href: platformHref(goldId, 'developer/products') },
          { label: 'Legacy line items', href: platformHref(goldId, 'developer/products/line-items') },
          { label: product.label },
        ]}
      />

      <Card>
        <DefinitionList>
          <Detail label="Key">{product.key}</Detail>
          <Detail label="Kind">{product.kind}</Detail>
          <Detail label="Linked feature">
            {product.moduleKey ? (
              <Link href={platformHref(goldId, 'developer/products/modules')} className="underline underline-offset-4">
                {product.moduleKey}
              </Link>
            ) : (
              '—'
            )}
          </Detail>
        </DefinitionList>
      </Card>

      <Card as="section">
        <SectionHeading>Presentation and sale state</SectionHeading>
        <ProductForm product={product} />
      </Card>
    </AppPage>
  );
}
