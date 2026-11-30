import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea } from '@/lib/route/platform';
import { getDb } from '@/lib/db/server';
import { loadTwilioProvider } from '@/lib/application/platform/twilio-provider';
import { loadSubaccountInventory, type SubaccountInventoryResult } from '@/lib/domain/providers/telephony-management';
import { TwilioProviderScreen, type Tab } from '@/features/platform/providers/twilio-provider-screen';

export const dynamic = 'force-dynamic';

const TABS: Tab[] = ['overview', 'accounts', 'subaccounts', 'organizations'];

export default async function TwilioProviderPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/administration/providers/twilio'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.providers');
  const { tab: requested, account: requestedAccount } = await searchParams;
  const tab: Tab = TABS.includes(requested as Tab) ? (requested as Tab) : 'overview';
  const db = await getDb();
  const model = await loadTwilioProvider(db);

  // Read from the carrier only on the tab that shows it, for the account asked for or the default.
  let inventory: { accountId: string; result: SubaccountInventoryResult | null; error: string | null } | null = null;
  if (tab === 'subaccounts') {
    const manageable = model.accounts.filter((account) => account.status === 'active' && account.verificationState === 'verified');
    const chosen = manageable.find((account) => account.id === requestedAccount) ?? manageable.find((account) => account.id === model.primary?.id) ?? manageable[0];
    if (chosen) {
      try {
        inventory = { accountId: chosen.id, result: await loadSubaccountInventory(db, { accountId: chosen.id }), error: null };
      } catch (error) {
        inventory = { accountId: chosen.id, result: null, error: error instanceof Error ? error.message : 'The carrier could not be read.' };
      }
    }
  }
  return <TwilioProviderScreen goldId={goldId} tab={tab} model={model} inventory={inventory} />;
}
