import { FinanceCollection } from '@/features/finance/collections/finance-collection';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';

export const dynamic = 'force-dynamic';
export default async function CollectionPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/finance/payments'>) {
  const { organizationId } = await params;
  // Offered under the Features its sidebar row follows; a direct link is refused the same way.
  await requireOperatingArea(organizationId, 'finance-payments');
  return <FinanceCollection organizationId={organizationId} kind="payments" query={await searchParams} />;
}
