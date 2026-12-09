import { platformParams } from '@/lib/route/platform';
import { notFound } from 'next/navigation';
import { requirePlatformArea, requirePlatformScope } from '@/lib/route/platform';
import { getDb } from '@/lib/db/server';
import { loadCatalogFamily } from '@/lib/application/administration/catalog-family';
import { CatalogFamilyScreen } from '@/features/administration/catalog/catalog-family-screen';

export const dynamic = 'force-dynamic';

export default async function ProductFamilyPage({ params }: PageProps<'/organizations/[organizationId]/administration/developer/products/[familyKey]'>) {
  const { organizationId: goldId, familyKey } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.developer');
  const { organization } = await requirePlatformScope(goldId);
  const model = await loadCatalogFamily(await getDb(), familyKey);
  if (!model) notFound();
  // A plan's record is GildOps' Finance; it is linked only for a member who prices there.
  return <CatalogFamilyScreen goldId={goldId} model={model} mayOpenPlans={organization.capabilities.includes('price.manage')} />;
}
