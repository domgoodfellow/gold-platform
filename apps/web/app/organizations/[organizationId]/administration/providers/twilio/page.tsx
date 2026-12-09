import { platformParams } from '@/lib/route/platform';
import { requirePlatformArea, requirePlatformScope } from '@/lib/route/platform';
import { getDb } from '@/lib/db/server';
import { loadTwilioProvider } from '@/lib/application/administration/twilio-provider';
import { loadSubaccountInventory, type SubaccountInventoryResult } from '@/lib/domain/providers/telephony-management';
import { TwilioProviderScreen, type Tab } from '@/features/administration/providers/twilio-provider-screen';

export const dynamic = 'force-dynamic';

const TABS: Tab[] = ['overview', 'accounts', 'subaccounts', 'resources', 'organizations'];

export default async function TwilioProviderPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/administration/providers/twilio'>) {
  const { organizationId: goldId } = await platformParams(params);
  await requirePlatformArea(goldId, 'platform.providers');
  const {organization: operating} = await requirePlatformScope(goldId);
  const { tab: requested, account: requestedAccount, configure } = await searchParams;
  const tab: Tab = requested==='dashboard' ? 'overview' : TABS.includes(requested as Tab) ? (requested as Tab) : 'overview';
  const db = await getDb();
  const accountId = typeof requestedAccount === 'string' ? requestedAccount : undefined;
  const model = await loadTwilioProvider(db, { accountId, resources:tab==='resources', organizationId:operating.id });

  // Read from the carrier only on the tab that shows it, for the account asked for or the default.
  let inventory: { accountId: string; result: SubaccountInventoryResult | null; error: string | null; localBlocker?: boolean } | null = null;
  if (tab === 'subaccounts') {
    const chosen = model.selected;
    if (model.blocker) {
      inventory = { accountId: chosen?.id ?? accountId ?? '', result: null, error: model.blocker, localBlocker: true };
    } else if (chosen) {
      try {
        inventory = { accountId: chosen.id, result: await loadSubaccountInventory(db, { accountId: chosen.id }), error: null };
      } catch (error) {
        inventory = { accountId: chosen.id, result: null, error: error instanceof Error ? error.message : 'The carrier could not be read.' };
      }
    }
  }
  return <TwilioProviderScreen goldId={goldId} tab={tab} model={model} inventory={inventory} openConfigure={configure === '1'} />;
}
