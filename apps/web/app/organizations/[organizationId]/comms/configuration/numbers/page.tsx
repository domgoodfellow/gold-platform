import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { CollectionToolbar, type ActiveFilter } from '@/components/patterns/collection-toolbar';
import { Hint } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { NumberList } from '@/features/communications/numbers/number-list';
import { PURPOSE_LABEL, READINESS_LABEL, outboundSummary } from '@/features/communications/numbers/labels';
import { loadNumberManagement } from '@/lib/application/communications/number-management';
import { NUMBER_PURPOSES, usesUndecided, type NumberReadiness, type PhoneNumber } from '@/lib/domain/reception/numbers';
import { areaLabel } from '@/lib/navigation/workspaces';
import { workspaceConfigCrumbs } from '@/lib/navigation/settings';
import { requireConfigurationTarget } from '@/lib/route/workspace-configuration';
import { Card } from '@/components/surfaces/card';

export const dynamic = 'force-dynamic';

const READINESS: readonly NumberReadiness[] = ['ready', 'setup_required', 'degraded', 'unavailable'];
const OUTBOUND = {
  sales: 'Sales allowed',
  no_sales: 'No sales calls',
  decide: 'Decide',
  paused: 'Paused',
} as const;
type OutboundFilter = keyof typeof OUTBOUND;

function outboundMatches(number: PhoneNumber, filter: OutboundFilter): boolean {
  if (filter === 'paused') return number.outboundRestriction !== null;
  if (filter === 'decide') return usesUndecided(number);
  if (filter === 'sales') return number.outboundRestriction === null && number.outboundUses.includes('sales');
  return !number.outboundUses.includes('sales');
}

/**
 * Numbers, a page of the Communications workspace. What a carrier knows about a number is a
 * provider resource, platform-scoped; this reads the organization-facing row it produced — what it
 * is used for, what it may be used to call, whether it is ready, who is currently dialling from it.
 * A number opens in the shared drawer with the same sections as its own page.
 *
 * No acquisition or search at the carrier here — that is provisioning, which belongs to GildOps and
 * not to this surface.
 */
export default async function CommsNumbersPage({
  params,
  searchParams,
}: PageProps<'/organizations/[organizationId]/comms/configuration/numbers'>) {
  const { organizationId } = await params;
  const query = await searchParams;
  const { db, organization, gate } = await requireConfigurationTarget(organizationId, 'phone-numbers', true);

  const text = (key: string) => (typeof query[key] === 'string' ? (query[key] as string).trim() : '');
  const search = text('q');
  const purpose = (NUMBER_PURPOSES as readonly string[]).includes(text('purpose')) ? text('purpose') : '';
  const status = (READINESS as readonly string[]).includes(text('status')) ? text('status') : '';
  const outbound = (Object.keys(OUTBOUND) as OutboundFilter[]).find((key) => key === text('outbound')) ?? null;

  const all = await loadNumberManagement(db, { organizationId, capabilities: organization.capabilities, roleName: organization.role });
  const digits = search.replace(/\D/g, '');
  const rows = all.filter(({ number }) =>
    (!search || (number.label ?? '').toLowerCase().includes(search.toLowerCase()) || (digits.length > 0 && number.e164.includes(digits)))
    && (!purpose || number.purpose === purpose)
    && (!status || number.readiness === status)
    && (!outbound || outboundMatches(number, outbound)));

  const base = `/organizations/${organizationId}/comms/configuration/numbers`;
  const view = { q: search, purpose, status, outbound: outbound ?? '' };
  const hrefWithout = (key: keyof typeof view) => {
    const params = new URLSearchParams(Object.entries({ ...view, [key]: '' }).filter(([, value]) => value));
    return params.size ? `${base}?${params}` : base;
  };
  const active: ActiveFilter[] = [
    ...(purpose ? [{ key: 'purpose', label: `Used for: ${PURPOSE_LABEL[purpose as PhoneNumber['purpose']]}`, removeHref: hrefWithout('purpose') }] : []),
    ...(status ? [{ key: 'status', label: `Status: ${READINESS_LABEL[status as NumberReadiness]}`, removeHref: hrefWithout('status') }] : []),
    ...(outbound ? [{ key: 'outbound', label: `Outbound: ${OUTBOUND[outbound]}`, removeHref: hrefWithout('outbound') }] : []),
  ];
  const decide = all.filter(({ number }) => usesUndecided(number) && outboundSummary(number).tone === 'warning').length;

  return (
    <AppPage>
      <CollectionHeader
        title={areaLabel('comms-numbers')}
        crumbs={workspaceConfigCrumbs(organizationId, 'phone-numbers', gate)}
      />
      {all.length > 0 ? (
        <CollectionToolbar
          action={base}
          search={{ name: 'q', value: search, label: 'Search numbers', placeholder: 'Name or number' }}
          filterCount={active.length}
          active={active}
          resetHref={base}
          viewId="numbers"
          filters={<>
            <SelectField name="purpose" aria-label="Used for" defaultValue={purpose} options={[{ value: '', label: 'Any use' }, ...NUMBER_PURPOSES.map((value) => ({ value, label: PURPOSE_LABEL[value] }))]} />
            <SelectField name="status" aria-label="Status" defaultValue={status} options={[{ value: '', label: 'Any status' }, ...READINESS.map((value) => ({ value, label: READINESS_LABEL[value] }))]} />
            <SelectField name="outbound" aria-label="Outbound" defaultValue={outbound ?? ''} options={[{ value: '', label: 'Any outbound' }, ...(Object.keys(OUTBOUND) as OutboundFilter[]).map((value) => ({ value, label: OUTBOUND[value] }))]} />
          </>}
        />
      ) : null}
      {decide > 0 && organization.capabilities.includes('organization.manage') ? (
        <Hint>
          {decide === 1 ? 'One general number places no sales calls until you decide what it may be used to call.' : `${decide} general numbers place no sales calls until you decide what they may be used to call.`}
        </Hint>
      ) : null}
      <NumberList organizationId={organizationId} rows={rows} filtered={active.length > 0 || !!search} />
      <Card><Hint>Numbers are added to a business by GildOps.</Hint></Card>
    </AppPage>
  );
}
