import { formatPhoneForDisplay } from '@/lib/display/phone';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { PageHeader } from '@/components/headers/page-header';
import { SectionHeading } from '@/components/surfaces/section';
import { Badge } from '@/components/display/data';
import { Hint } from '@/components/controls/inputs';
import { READINESS_LABEL, READINESS_TONE } from '@/features/communications/numbers/labels';
import { numberTitle } from '@/features/communications/numbers/number-list';
import { NumberSections } from '@/features/communications/numbers/number-sections';
import { loadNumberManagement } from '@/lib/application/communications/number-management';
import { listCallPage } from '@/lib/domain/reception/calls';
import { areaLabel } from '@/lib/navigation/workspaces';
import { workspaceConfigCrumbs } from '@/lib/navigation/settings';
import { requireConfigurationTarget } from '@/lib/route/workspace-configuration';
import { Card } from '@/components/surfaces/card';

export const dynamic = 'force-dynamic';

/**
 * One number's own page: the same configuration sections the Numbers list opens in its drawer, and
 * the calls that have used it. Everything is a fact this organization is entitled to about its own
 * row — never a provider identifier: no account, no SID. What the carrier knows is read as one word
 * (ready, setup required, degraded, unavailable).
 */
export default async function PhoneNumberDetailPage({
  params,
}: PageProps<'/organizations/[organizationId]/comms/configuration/numbers/[phoneNumberId]'>) {
  const { organizationId, phoneNumberId } = await params;
  const { db, organization, gate } = await requireConfigurationTarget(organizationId, 'phone-numbers', true);

  const mayCall = organization.capabilities.includes('call.place');
  const [all, recent] = await Promise.all([
    loadNumberManagement(db, { organizationId, capabilities: organization.capabilities, roleName: organization.role }),
    mayCall ? listCallPage(db, { organizationId, filter: { phoneNumberId }, limit: 5 }) : Promise.resolve({ items: [], nextCursor: null }),
  ]);
  const data = all.find((row) => row.number.id === phoneNumberId);
  if (!data) notFound();
  const { number } = data;
  const callsBase = `/organizations/${organizationId}/calls`;

  return (
    <AppPage>
      <PageHeader
        title={numberTitle(number)}
        crumbs={[...workspaceConfigCrumbs(organizationId, 'phone-numbers', gate), { label: areaLabel('comms-numbers'), href: `/organizations/${organizationId}/comms/configuration/numbers` }]}
        meta={<Badge tone={READINESS_TONE[number.readiness]}>{READINESS_LABEL[number.readiness]}</Badge>}
      />

      <NumberSections data={data} surface="card" />

      <Card as="section">
        <SectionHeading>Recent calls</SectionHeading>
        {!mayCall ? <Hint className="mt-2">Your role cannot view call history.</Hint> :
        recent.items.length === 0 ? (
          <Hint className="mt-2">No calls have used this number yet.</Hint>
        ) : (
          <>
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {recent.items.map((call) => (
                <li key={call.id}>
                  <Link href={`${callsBase}/${call.id}`} className="underline underline-offset-4">
                    {call.customerName ?? (call.externalNumber ? formatPhoneForDisplay(call.externalNumber) : 'Withheld number')}
                  </Link>
                  <span className="ml-2 text-muted">{call.direction === 'inbound' ? 'Inbound' : 'Outbound'}</span>
                </li>
              ))}
            </ul>
            <Link href={`${callsBase}?number=${number.id}`} className="mt-2 inline-block text-sm underline underline-offset-4">All calls on this number</Link>
          </>
        )}
      </Card>
    </AppPage>
  );
}
