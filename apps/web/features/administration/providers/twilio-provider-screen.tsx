import { PROVIDERS_LABEL, platformAncestry, platformHref } from '@/lib/navigation/administration';
import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import { ProviderOperationHistory } from './operation-history';
import { ReviewWithAgent } from './review-with-agent';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { AppPage } from '@/components/layout/app-page';
import { ConfigureRegistrar } from '@/components/panels/configure-registrar';
import { PageHeader } from '@/components/headers/page-header';
import { SectionHeader } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { ButtonLink } from '@/components/controls/button';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { CopyField } from '@/components/controls/copy-field';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { ViewNav } from '@/components/navigation/view-nav';
import { telephonyCredentialKinds, telephonyResourceLabel } from '@/lib/adapters/telephony';
import type { ProviderOrganizationStanding } from '@/lib/domain/providers/accounts';
import { localHealth } from '@/lib/domain/providers/reconciliation';
import type { TwilioProviderModel } from '@/lib/application/administration/twilio-provider';
import { TenantHealthBadge } from '@/features/administration/providers/health-badge';
import { credentialKindLabel, driftLabel, driftTone, provisioningLabel, provisioningTone, resourceStatusLabel } from './labels';
import { ScheduledCheckSection } from './scheduled-check';
import { ReconcileControl } from '@/features/administration/providers/twilio-account-controls';
import { Widget, WidgetGrid } from '@/components/display/widget';
import { ProviderIcon } from './provider-icon';
import { AccountCreateDialog } from './accounts/account-create-dialog';
import { ProviderAccountsTable } from './accounts/provider-accounts-table';
import { TwilioConfiguration } from '@/features/administration/providers/twilio-configuration';
import { ProvisionTwilioForm } from '@/features/administration/organizations/forms';
import type { SubaccountInventoryResult } from '@/lib/domain/providers/telephony-management';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import { SubaccountInventoryView } from '@/features/administration/providers/subaccounts';

const TABS = [
  ['overview', 'Dashboard'],
  ['accounts', 'Accounts'],
  ['subaccounts', 'Subaccounts'],
  ['resources', 'Resources'],
  ['organizations', 'Organizations'],
] as const;
export type Tab = (typeof TABS)[number][0];

function when(value: string | null): string {
  return value ? new Date(value).toLocaleString() : '—';
}

type Inventory = { accountId: string; result: SubaccountInventoryResult | null; error: string | null; localBlocker?: boolean } | null;

export function TwilioProviderScreen({ goldId, tab, model, inventory, openConfigure = false }: {
  goldId: string; tab: Tab; model: TwilioProviderModel; inventory: Inventory;
  /** An Edit account link asked for the selected account's settings drawer. */
  openConfigure?: boolean;
}) {
  const { accounts, selected, blocker, attention, accountLabel, organizationNames,
    standingCountByAccount, activeBoundCount, resourceTotal } = model;
  const accountContext = model.requestedAccountId ?? selected?.id;
  // Edit account keeps the current tab and opens the settings drawer for that account.
  const editHref = (view: Tab) => (accountId: string) => platformHref(goldId, `providers/twilio?tab=${view}&account=${encodeURIComponent(accountId)}&configure=1`);

  return (
    <AppPage>
      <PageHeader
        title={<span className="inline-flex items-center gap-3"><ProviderIcon providerKey="twilio" label="Twilio" size="large" />Twilio</span>}
        breadcrumbLabel="Twilio"
        crumbs={[...platformAncestry(goldId, 'providers'), { label: PROVIDERS_LABEL, href: platformHref(goldId, 'providers') }]}
        actions={<>{selected ? <ReviewWithAgent accountId={selected.id} /> : null}<AccountCreateDialog providerKey="twilio" label="Twilio" kinds={telephonyCredentialKinds()} /></>}
        configure={Boolean(selected) || accounts.length === 0}
      />

      <ViewNav label="Twilio" current={tab} variant="line" views={TABS.map(([key, label]) => ({
        key, label, href: platformHref(goldId, `providers/twilio?tab=${key}${accountContext ? `&account=${encodeURIComponent(accountContext)}` : ''}`),
      }))} />

      {tab === 'overview' ? <>
        <SubaccountAccountPicker goldId={goldId} accounts={accounts} current={selected?.id??null} tab="overview" />
        <WidgetGrid role="region" aria-label="Account and organization readiness">
          <Widget title="Connection" value={!selected?'No account selected':selected.status==='disabled'?'Disabled':selected.verificationState==='verified'?'Verified':selected.verificationState==='failed'?'Verification failed':'Not verified'} note={selected?.label} />
          <Widget title="Credential" value={selected?.credentialSetAt?'Stored':'Not set'} note={selected?credentialKindLabel(selected.credentialKind):undefined} />
          <Widget title="Active calling accounts" value={selected?activeBoundCount:'Unavailable'} href={platformHref(goldId,`providers/twilio?tab=organizations${accountContext?`&account=${encodeURIComponent(accountContext)}`:''}`)} />
          <Widget title="Recorded resources" value={selected?resourceTotal:'Unavailable'} href={platformHref(goldId,`providers/twilio?tab=resources${accountContext?`&account=${encodeURIComponent(accountContext)}`:''}`)} />
        </WidgetGrid>
        {blocker?<Alert><AlertTitle>Account needs attention</AlertTitle><AlertDescription className="break-words [overflow-wrap:anywhere]">{blocker}</AlertDescription></Alert>:null}
        <Card as="section">
          <SectionHeader title="Accounts" action={<ButtonLink tone="ghost" size="small" href={platformHref(goldId,`providers/twilio?tab=accounts${accountContext?`&account=${encodeURIComponent(accountContext)}`:''}`)}>View all</ButtonLink>} />
          <ProviderAccountsTable goldId={goldId} providerKey="twilio" accounts={selected?[selected]:accounts.slice(0,3)} editHref={editHref('overview')} />
        </Card>
        {selected ? <ScheduledCheckSection account={selected} delegation={model.delegation} canReconcile /> : null}
        <Card as="section">
          <SectionHeader title="Provisioning and reconciliation" action={<ButtonLink tone="ghost" size="small" href={platformHref(goldId,`providers/twilio?tab=organizations${accountContext?`&account=${encodeURIComponent(accountContext)}`:''}`)}>Review organizations</ButtonLink>} />
          <TenantTable goldId={goldId} rows={Object.assign(attention.slice(0,8),{total:attention.length})} accountLabel={accountLabel} />
        </Card>
      </> : null}

      {tab === 'accounts' ? (
        <ProviderAccountsTable goldId={goldId} providerKey="twilio" accounts={accounts} organizationCounts={standingCountByAccount} editHref={editHref('accounts')} />
      ) : null}

      {tab === 'subaccounts' ? (
        <div className="flex flex-col gap-4">
          <SubaccountAccountPicker goldId={goldId} accounts={model.accounts} current={selected?.id ?? null} tab="subaccounts" />
          {!inventory ? (
            <Card><p className="text-sm text-muted">Verify an active account to read its subaccounts.</p></Card>
          ) : inventory.error ? (
            <Alert variant="destructive">
              <AlertTitle>{inventory.localBlocker ? 'Choose an available account' : 'The carrier could not be read'}</AlertTitle>
              <AlertDescription className="break-words [overflow-wrap:anywhere]">{inventory.error}</AlertDescription>
            </Alert>
          ) : inventory.result ? (
            <SubaccountInventoryView goldId={goldId} inventory={inventory.result} />
          ) : null}
        </div>
      ) : null}

      {tab === 'resources' ? <>
        <SubaccountAccountPicker goldId={goldId} accounts={accounts} current={selected?.id??null} tab="resources" />
        {!selected?<Card><p className="text-sm text-muted">Choose a parent account to inspect its recorded resources.</p></Card>:<Card as="section">
          <SectionHeader title="Resources" />
          <DataTable rows={Object.assign(model.resourceInventory?.resources??[],{total:model.resourceInventory?.total??0})} rowKey={resource=>resource.id}
            empty="No resources recorded under this account. Open an organization to provision its calling account or manage numbers."
            columns={[
              {key:'type',header:'Resource',emphasis:'primary',cell:resource=>resource.e164?formatPhoneForDisplay(resource.e164):telephonyResourceLabel(resource.resourceType)},
              {key:'organization',header:'Organization',cell:resource=>organizationNames[resource.organizationId]??'Unavailable'},
              {key:'status',header:'Status',cell:resource=><Badge tone={resource.status==='active'?'success':resource.status==='failed'?'danger':'neutral'}>{resourceStatusLabel(resource.status)}</Badge>},
              {key:'identifier',header:'Identifier',cell:resource=><CopyField value={resource.externalId} label={`${telephonyResourceLabel(resource.resourceType)} identifier`} size="small" mono masked />},
            ]} actions={resource=><ButtonLink size="small" tone="secondary" href={platformHref(goldId,`organizations/${resource.organizationId}/providers#numbers`)}>Manage</ButtonLink>} />
        </Card>}
        <Card as="section"><SectionHeader title="Number management" />
          <DataTable rows={model.bound} rowKey={row=>row.organizationId} empty="Provision an organization's calling account before adding numbers."
            columns={[{key:'organization',header:'Organization',emphasis:'primary',cell:row=>row.organizationName},{key:'status',header:'Calling account',cell:row=><TenantHealthBadge health={localHealth(row)} />}]}
            actions={row=><ButtonLink size="small" tone="secondary" href={platformHref(goldId,`organizations/${row.organizationId}/providers#numbers`)}>Manage numbers</ButtonLink>} />
        </Card>
      </>:null}

      {tab === 'organizations' ? (
        <div className="flex flex-col gap-4">
          <SubaccountAccountPicker goldId={goldId} accounts={accounts} current={selected?.id ?? null} tab="organizations" />
          {selected && !blocker ? (
            <ReconcileControl
              accountId={selected.id}
              requestId={randomUUID()}
              organizationNames={organizationNames}
              subaccountsHref={platformHref(goldId, `providers/twilio?tab=subaccounts&account=${selected.id}`)}
            />
          ) : (
            <Card><p className="text-sm text-muted">{blocker}</p></Card>
          )}
          <TenantTable goldId={goldId} rows={model.scopedStandings} accountLabel={accountLabel} withProvisioning={!blocker} providerAccountId={selected?.id} />
        </div>
      ) : null}

      {tab === 'overview' || tab === 'organizations' ? <ProviderOperationHistory goldId={goldId} accounts={accounts} operations={model.operations} /> : null}

      {selected || accounts.length === 0 ? <ConfigureRegistrar widthKey="administration.twilio.configuration" title="Twilio account settings" openOnArrival={openConfigure && Boolean(selected)} settingsHref={platformHref(goldId, `providers/twilio/configure${selected ? `?account=${selected.id}` : '?account=new'}`)}>
        <TwilioConfiguration account={selected} />
      </ConfigureRegistrar> : null}
    </AppPage>
  );
}

function TenantTable({
  goldId,
  rows,
  accountLabel,
  withProvisioning,
  providerAccountId,
}: {
  goldId: string;
  rows: ProviderOrganizationStanding[];
  accountLabel: Map<string, string>;
  withProvisioning?: boolean;
  providerAccountId?: string;
}) {
  return (
    <DataTable
      // Seven facts and an action: below a wide container the row becomes a card, so Provision is never scrolled out of view.
      tableFrom="wide"
      rows={rows}
      rowKey={(row) => row.organizationId}
      empty="No organization findings require attention."
      columns={[
        {
          key: 'organization',
          header: 'Organization',
          emphasis: 'primary',
          cell: (row) => (
            <Link href={platformHref(goldId, `organizations/${row.organizationId}/providers`)} className="font-medium underline-offset-4 hover:underline">
              {row.organizationName}
            </Link>
          ),
        },
        { key: 'provisioning', header: 'Calling account', cell: (row) => <Badge tone={provisioningTone(row.bindingId ? row.bindingStatus : null)}>{provisioningLabel(row.bindingId ? row.bindingStatus : null)}</Badge> },
        { key: 'carrier', header: 'At Twilio', cell: (row) => row.bindingStatus === 'active' ? <Badge tone={driftTone(row.reconciliationState)}>{driftLabel(row.reconciliationState)}</Badge> : '—' },
        { key: 'subaccount', header: 'Subaccount', visibility:'card-only', cell: (row) => <span className="break-all font-mono text-xs">{row.externalAccountId ?? '—'}</span> },
        {
          key: 'account',
          header: 'Under account',
          visibility: 'card-only',
          cell: (row) => (row.bindingId ? (row.providerAccountId ? (accountLabel.get(row.providerAccountId) ?? 'Unknown account') : 'Deployment credential') : '—'),
        },
        { key: 'resources', header: 'Resources', numeric: true, cell: (row) => row.resourceCount },
        { key: 'reconciled', header: 'Last reconciled', cell: (row) => when(row.lastReconciledAt) },
        {
          key: 'detail',
          header: 'Detail',
          visibility:'card-only',
          cell: (row) => <span className="block max-w-56 whitespace-normal break-words text-xs text-muted-foreground [overflow-wrap:anywhere]">{row.lastError ?? row.reconciliationDetail ?? '—'}</span>,
        },
      ]}
      actions={
        withProvisioning
          ? (row) =>
              !row.bindingId || row.bindingStatus === 'failed' ? <ProvisionTwilioForm organizationId={row.organizationId} providerAccountId={providerAccountId}
                label="Provision" ariaLabel={`Provision a calling account for ${row.organizationName}`} /> : null
          : undefined
      }
    />
  );
}

/** One link per parent account that can be read, when there is more than one. */
function SubaccountAccountPicker({ goldId, accounts, current, tab }: { goldId: string; accounts: ProviderAccount[]; current: string | null; tab: Tab }) {
  if (accounts.length === 0) return null;
  return (
    <nav aria-label="Parent account" className="flex flex-wrap gap-2">
      {accounts.map((account) => (
        <ButtonLink
          key={account.id}
          href={platformHref(goldId, `providers/twilio?tab=${tab}&account=${account.id}`)}
          tone={account.id === current ? 'primary' : 'secondary'}
          size="small"
          aria-current={account.id === current ? 'page' : undefined}
        >
          {account.label}
        </ButtonLink>
      ))}
    </nav>
  );
}
