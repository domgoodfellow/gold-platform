import { formatPhoneForDisplay } from '@/lib/display/phone';
import { CopyField } from '@/components/controls/copy-field';
import { providerResourceForDisplay } from '@/lib/application/administration/provider-resources';
import { resourceStatusLabel } from './labels';
import Link from 'next/link';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { SectionHeading } from '@/components/surfaces/section';
import { ButtonLink } from '@/components/controls/button';
import { platformHref } from '@/lib/navigation/administration';
import { telephonyNumberCallbacks, telephonyResourceLabel } from '@/lib/adapters/telephony';
import type { InventoryRow, SubaccountKind } from '@/lib/domain/providers/reconciliation';
import type { SubaccountInspection, SubaccountInventoryResult } from '@/lib/domain/providers/telephony-management';
import { SubaccountLifecycle, SubaccountRowMenu } from './subaccount-controls';
import { Card } from '@/components/surfaces/card';

const KIND: Record<SubaccountKind, { label: string; tone: 'neutral' | 'success' | 'danger' }> = {
  bound: { label: 'Bound', tone: 'success' },
  orphaned: { label: 'Orphaned', tone: 'danger' },
  duplicate: { label: 'Duplicate', tone: 'danger' },
  unbound: { label: 'Unbound', tone: 'neutral' },
  closed: { label: 'Closed', tone: 'neutral' },
};

/** A bound subaccount the carrier reports as closed or suspended needs attention of its own. */
function kindOf(row: InventoryRow): { label: string; tone: 'neutral' | 'success' | 'danger' } {
  if (row.kind === 'bound' && row.carrierStatus === 'closed') return { label: 'Bound, closed at carrier', tone: 'danger' };
  if (row.kind === 'bound' && row.carrierStatus === 'suspended') return { label: 'Bound, suspended', tone: 'neutral' };
  if (row.disabledHere) return { label: 'Disabled here', tone: 'neutral' };
  return KIND[row.kind];
}

function SubaccountKindBadge({ row }: { row: InventoryRow }) {
  const kind = kindOf(row);
  return <Badge tone={kind.tone}>{kind.label}</Badge>;
}

function CarrierStatus({ status }: { status: string | null }) {
  return <Badge tone={status === 'active' ? 'success' : 'neutral'}>{status ? status[0].toUpperCase() + status.slice(1) : 'Unknown'}</Badge>;
}

function when(value: string | null | undefined): string {
  return value ? new Date(value).toLocaleString() : '—';
}

const ORDER: Record<SubaccountKind, number> = { duplicate: 0, orphaned: 1, bound: 2, unbound: 3, closed: 4 };

export function SubaccountInventoryView({ goldId, inventory }: { goldId: string; inventory: SubaccountInventoryResult }) {
  const accountId = inventory.account.id;
  const counts = new Map<SubaccountKind, number>();
  for (const row of inventory.rows) counts.set(row.kind, (counts.get(row.kind) ?? 0) + 1);
  const rows = [...inventory.rows].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.friendlyName ?? '').localeCompare(b.friendlyName ?? ''));
  const closedBound = inventory.rows.filter((row) => row.kind === 'bound' && row.carrierStatus === 'closed');

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <DefinitionList>
          {(['bound', 'orphaned', 'duplicate', 'unbound', 'closed'] as const).map((kind) => (
            <Detail key={kind} label={KIND[kind].label}>{counts.get(kind) ?? 0}</Detail>
          ))}
          <Detail label="Read from the carrier">{when(inventory.checkedAt)}</Detail>
        </DefinitionList>
      </Card>

      {inventory.duplicates.length > 0 ? (
        <Card as="section" className="flex flex-col gap-3">
          <SectionHeading>Duplicates</SectionHeading>
          <DataTable
            rows={inventory.duplicates}
            rowKey={(group) => group.organization.id}
            empty="No duplicates."
            columns={[
              { key: 'organization', header: 'Organization', emphasis: 'primary', cell: (group) => group.organization.name },
              { key: 'recorded', header: 'Recorded subaccount', cell: (group) => group.boundSid ? <CopyField value={group.boundSid} label="Recorded subaccount ID" size="small" mono masked /> : 'None' },
              { key: 'candidates', header: 'Unrecorded with its name', numeric: true, cell: (group) => group.candidates.length },
            ]}
            actions={(group) => (
              <ButtonLink
                size="small"
                href={platformHref(goldId, `providers/twilio/subaccounts/resolve?account=${accountId}&organization=${group.organization.id}`)}
              >
                {group.boundSid ? 'Review duplicates' : 'Choose one to keep'}
              </ButtonLink>
            )}
          />
        </Card>
      ) : null}

      {closedBound.length > 0 ? (
        <Alert variant="destructive">
          <AlertTitle>Closed at the carrier but still recorded</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {closedBound.map((row) => (
                <li key={row.sid}>
                  <Link href={platformHref(goldId, `providers/twilio/subaccounts/${row.sid}?account=${accountId}`)} className="underline-offset-4 hover:underline">{row.organization?.name ?? row.sid}</Link>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      <DataTable
        rows={rows}
        rowKey={(row) => row.sid}
        tableFrom="wide"
        empty="No subaccounts beneath this account."
        columns={[
          {
            key: 'subaccount',
            header: 'Subaccount',
            emphasis: 'primary',
            cell: (row) => (
              <div>
                <Link href={platformHref(goldId, `providers/twilio/subaccounts/${row.sid}?account=${accountId}`)} className="font-medium underline-offset-4 hover:underline">
                  {row.friendlyName ?? 'Unnamed'}
                </Link>
                <CopyField value={row.sid} label="Subaccount ID" size="small" mono masked />
              </div>
            ),
          },
          { key: 'finding', header: 'Finding', cell: (row) => <SubaccountKindBadge row={row} /> },
          { key: 'carrier', header: 'At carrier', cell: (row) => <CarrierStatus status={row.carrierStatus} /> },
          {
            key: 'organization',
            header: 'Organization',
            cell: (row) => row.organization
              ? <Link href={platformHref(goldId, `organizations/${row.organization.id}/providers`)} className="underline-offset-4 hover:underline">{row.organization.name}</Link>
              : '—',
          },
          { key: 'created', header: 'Created', cell: (row) => when(row.createdAt) },
          { key: 'updated', header: 'Updated', cell: (row) => when(row.updatedAt) },
        ]}
        actions={(row) => <SubaccountRowMenu goldId={goldId} accountId={accountId} row={row} />}
      />
    </div>
  );
}

export function SubaccountDetailView({ goldId, inspection }: { goldId: string; inspection: SubaccountInspection }) {
  const { account, row, detail, resources } = inspection;
  const expected = telephonyNumberCallbacks();
  const usage = detail.usage;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <DefinitionList>
          <Detail label="Subaccount SID"><span className="font-mono text-xs">{row.sid}</span></Detail>
          <Detail label="At carrier"><CarrierStatus status={row.carrierStatus} /></Detail>
          <Detail label="Finding"><SubaccountKindBadge row={row} /></Detail>
          <Detail label="Organization">
            {row.organization
              ? <Link href={platformHref(goldId, `organizations/${row.organization.id}/providers`)} className="underline-offset-4 hover:underline">{row.organization.name}</Link>
              : '—'}
          </Detail>
          <Detail label="Parent account">{account.label}</Detail>
          <Detail label="Created">{when(row.createdAt)}</Detail>
          <Detail label="Updated">{when(row.updatedAt)}</Detail>
          <Detail label="Usage this month">{usage?.amount != null ? `${usage.currency ?? ''} ${usage.amount}`.trim() : 'Not reported'}</Detail>
          <Detail label="API keys">{detail.apiKeyCount}</Detail>
          <Detail label="Applications">{detail.applicationCount}</Detail>
          <Detail label="Read from the carrier">{when(inspection.checkedAt)}</Detail>
        </DefinitionList>
      </Card>

      <Card as="section" className="flex flex-col gap-3">
        <SectionHeading>Phone numbers</SectionHeading>
        <DataTable
          rows={detail.numbers}
          rowKey={(number) => number.sid}
          empty="No numbers in this subaccount."
          columns={[
            { key: 'number', header: 'Number', emphasis: 'primary', cell: (number) => formatPhoneForDisplay(number.e164) },
            { key: 'name', header: 'Name', cell: (number) => formatPhoneForDisplay(number.friendlyName ?? '—') },
            {
              key: 'capabilities',
              header: 'Supports',
              cell: (number) => (['voice', 'sms', 'mms'] as const).filter((key) => number.capabilities[key]).map((key) => key.toUpperCase()).join(', ') || '—',
            },
            {
              key: 'callbacks',
              header: 'Calls go to',
              cell: (number) => expected && number.voiceUrl === expected.voiceUrl && number.statusCallback === expected.statusCallback
                ? 'GildOps'
                : number.voiceUrl ? 'Elsewhere' : 'Nowhere',
            },
            { key: 'created', header: 'Bought', cell: (number) => when(number.createdAt) },
          ]}
        />
      </Card>

      {row.kind === 'bound' ? (
        <Card as="section" className="flex flex-col gap-3">
          <SectionHeading>Recorded by GildOps</SectionHeading>
          <DataTable
            rows={resources.map(providerResourceForDisplay)}
            rowKey={(resource) => resource.id}
            empty="Nothing recorded."
            columns={[
              { key: 'type', header: 'Resource', emphasis: 'primary', cell: (resource) => resource.e164 ? formatPhoneForDisplay(resource.e164) : telephonyResourceLabel(resource.resourceType) },
              { key: 'external', header: 'Identifier', cell: (resource) => <CopyField value={resource.externalId} label={`${telephonyResourceLabel(resource.resourceType)} identifier`} size="small" mono masked /> },
              { key: 'status', header: 'Status', cell: (resource) => resourceStatusLabel(resource.status) },
            ]}
          />
        </Card>
      ) : null}

      {/* Always mounted, so a change's confirmation survives the page refreshing to its result. */}
      <SubaccountLifecycle
            accountId={account.id}
            sid={row.sid}
            friendlyName={row.friendlyName}
            carrierStatus={row.carrierStatus}
            organizationName={row.kind === 'bound' ? row.organization?.name ?? null : null}
            numbers={detail.numbers.map((number) => ({ sid: number.sid, e164: number.e164 }))}
            apiKeyCount={detail.apiKeyCount}
            applicationCount={detail.applicationCount}
            closedButRecorded={row.kind === 'bound' && row.carrierStatus === 'closed'}
            subaccountsHref={platformHref(goldId, `providers/twilio?tab=subaccounts&account=${account.id}`)}
          />
    </div>
  );
}
