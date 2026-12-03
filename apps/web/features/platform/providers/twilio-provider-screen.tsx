import { PROVIDERS_LABEL, platformAncestry, platformHref } from '@/lib/platform-navigation';
import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import { ProviderOperationHistory } from './operation-history';
import { ReviewWithAgent } from './review-with-agent';
import { Alert, AlertDescription, AlertTitle } from '@gold/ui/components/alert';
import { AppPage } from '@/components/layout/app-page';
import { ConfigureRegistrar } from '@/components/panels/configure-registrar';
import { PageHeader } from '@/components/headers/page-header';
import { Section, SectionHeader } from '@/components/surfaces/section';
import { ButtonLink } from '@/components/controls/button';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { ViewNav } from '@/components/navigation/view-nav';
import { telephonyCredentialKinds, telephonyResourceLabel } from '@/lib/adapters/telephony';
import type { ProviderOrganizationStanding } from '@/lib/domain/providers/accounts';
import { localHealth } from '@/lib/domain/providers/reconciliation';
import type { TwilioProviderModel } from '@/lib/application/platform/twilio-provider';
import { TenantHealthBadge } from '@/features/platform/providers/health-badge';
import { ReconcileControl } from '@/features/platform/providers/twilio-account-controls';
import { Widget, WidgetGrid } from '@/components/display/widget';
import { ProviderIcon } from './provider-icon';
import { AccountCreateDialog } from './accounts/account-create-dialog';
import { ProviderAccountsTable } from './accounts/provider-accounts-table';
import { TwilioConfiguration } from '@/features/platform/providers/twilio-configuration';
import { ProvisionTwilioForm } from '@/features/platform/organizations/forms';
import type { SubaccountInventoryResult } from '@/lib/domain/providers/telephony-management';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import { SubaccountInventoryView } from '@/features/platform/providers/subaccounts';

const TABS = [
  ['overview', 'Dashboard'],
  ['accounts', 'Accounts'],
  ['subaccounts', 'Subaccounts'],
  ['resources', 'Resources'],
  ['organizations', 'Organizations'],
] as const;
export type Tab = (typeof TABS)[number][0];

function telephonyCredentialLabel(kind:string):string { return kind==='auth_token'?'Account authentication token':'API key'; }

function when(value: string | null): string {
  return value ? new Date(value).toLocaleString() : '—';
}

type Inventory = { accountId: string; result: SubaccountInventoryResult | null; error: string | null; localBlocker?: boolean } | null;

export function TwilioProviderScreen({ goldId, tab, model, inventory }: { goldId: string; tab: Tab; model: TwilioProviderModel; inventory: Inventory }) {
  const { accounts, selected, blocker, attention, accountLabel, organizationNames,
    standingCountByAccount, activeBoundCount, resourceTotal } = model;
  const accountContext = model.requestedAccountId ?? selected?.id;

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
          <Widget title="Credential" value={selected?.credentialSetAt?'Stored':'Not set'} note={selected?telephonyCredentialLabel(selected.credentialKind):undefined} />
          <Widget title="Active calling accounts" value={selected?activeBoundCount:'Unavailable'} href={platformHref(goldId,`providers/twilio?tab=organizations${accountContext?`&account=${encodeURIComponent(accountContext)}`:''}`)} />
          <Widget title="Recorded resources" value={selected?resourceTotal:'Unavailable'} href={platformHref(goldId,`providers/twilio?tab=resources${accountContext?`&account=${encodeURIComponent(accountContext)}`:''}`)} />
        </WidgetGrid>
        {blocker?<Alert><AlertTitle>Account needs attention</AlertTitle><AlertDescription className="break-words [overflow-wrap:anywhere]">{blocker}</AlertDescription></Alert>:null}
        <Section>
          <SectionHeader title="Accounts" action={<ButtonLink tone="ghost" size="small" href={platformHref(goldId,`providers/twilio?tab=accounts${accountContext?`&account=${encodeURIComponent(accountContext)}`:''}`)}>View all</ButtonLink>} />
          <ProviderAccountsTable goldId={goldId} providerKey="twilio" accounts={selected?[selected]:accounts.slice(0,3)} />
        </Section>
        <Section>
          <SectionHeader title="Provisioning and reconciliation" action={<ButtonLink tone="ghost" size="small" href={platformHref(goldId,`providers/twilio?tab=organizations${accountContext?`&account=${encodeURIComponent(accountContext)}`:''}`)}>Review organizations</ButtonLink>} />
          <TenantTable goldId={goldId} rows={Object.assign(attention.slice(0,8),{total:attention.length})} accountLabel={accountLabel} />
        </Section>
      </> : null}

      {tab === 'overview' || tab === 'organizations' ? <ProviderOperationHistory goldId={goldId} accounts={accounts} operations={model.operations} /> : null}

      {tab === 'accounts' ? (
        <div className="flex flex-col gap-4">
          <DataTable
            rows={accounts}
            rowKey={(account) => account.id}
            empty="No GildOps account is recorded. Existing scopes use the deployment’s own credential."
            columns={[
              {
                key: 'label',
                header: 'Account',
                emphasis: 'primary',
                cell: (account) => (
                  <div>
                    <span className="font-medium">{account.label}</span>
                    {account.isDefault ? <Badge className="ml-2">Default</Badge> : null}
                    <span className="block max-w-56 whitespace-normal break-all font-mono text-xs text-muted-foreground">{account.externalAccountId ?? '—'}</span>
                  </div>
                ),
              },
              {
                key: 'credential',
                header: 'Credential',
                cell: (account) => (
                  <div className="max-w-40 whitespace-normal break-words [overflow-wrap:anywhere]">
                    {account.credentialKind}
                    <span className="block text-xs text-muted-foreground">
                      {account.credentialSetAt ? `Set ${when(account.credentialSetAt)}` : 'None stored'}
                      {account.credentialIdentifier ? ` · ${account.credentialIdentifier}` : ''}
                    </span>
                  </div>
                ),
              },
              {
                key: 'state',
                header: 'State',
                cell: (account) => (
                  <div>
                    {account.status === 'disabled' ? 'Disabled' : 'Active'} · {account.verificationState}
                    {account.verificationError ? <span className="block max-w-56 whitespace-normal break-words text-xs text-danger [overflow-wrap:anywhere]">{account.verificationError}</span> : null}
                  </div>
                ),
              },
              { key: 'verified', header: 'Last verified', cell: (account) => when(account.lastVerifiedAt) },
              {
                key: 'organizations',
                header: 'Organizations',
                numeric: true,
                cell: (account) => standingCountByAccount.get(account.id) ?? 0,
              },
            ]}
            actions={(account) => (
              <ButtonLink href={platformHref(goldId, `providers/twilio/configure?account=${account.id}`)} tone="secondary" size="small">
                Configure
              </ButtonLink>
            )}
          />
        </div>
      ) : null}

      {tab === 'subaccounts' ? (
        <div className="flex flex-col gap-4">
          <SubaccountAccountPicker goldId={goldId} accounts={model.accounts} current={selected?.id ?? null} tab="subaccounts" />
          {!inventory ? (
            <p className="text-sm text-muted">Verify an active account to read its subaccounts.</p>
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
        {!selected?<p className="text-sm text-muted">Choose a parent account to inspect its recorded resources.</p>:<Section>
          <SectionHeader title="Resources" />
          <DataTable rows={Object.assign(model.resourceInventory?.resources??[],{total:model.resourceInventory?.total??0})} rowKey={resource=>resource.id}
            empty="No resources recorded under this account. Open an organization to provision its calling account or manage numbers."
            columns={[
              {key:'type',header:'Resource',emphasis:'primary',cell:resource=>typeof resource.config.e164==='string'?resource.config.e164:telephonyResourceLabel(resource.resourceType)},
              {key:'organization',header:'Organization',cell:resource=>organizationNames[resource.organizationId]??'Unavailable'},
              {key:'status',header:'Status',cell:resource=><Badge>{resource.status}</Badge>},
              {key:'identifier',header:'Identifier',visibility:'card-only',cell:resource=><span className="break-all font-mono text-xs">{resource.externalId}</span>},
            ]} actions={resource=><ButtonLink size="small" tone="secondary" href={platformHref(goldId,`organizations/${resource.organizationId}/providers#numbers`)}>Manage</ButtonLink>} />
        </Section>}
        <Section><SectionHeader title="Number management" />
          <DataTable rows={model.bound} rowKey={row=>row.organizationId} empty="Provision an organization's calling account before adding numbers."
            columns={[{key:'organization',header:'Organization',emphasis:'primary',cell:row=>row.organizationName},{key:'status',header:'State',cell:row=><TenantHealthBadge health={localHealth(row)} />}]}
            actions={row=><ButtonLink size="small" tone="secondary" href={platformHref(goldId,`organizations/${row.organizationId}/providers#numbers`)}>Manage numbers</ButtonLink>} />
        </Section>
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
            <p className="text-sm text-muted">{blocker}</p>
          )}
          <TenantTable goldId={goldId} rows={model.scopedStandings} accountLabel={accountLabel} withProvisioning={!blocker} providerAccountId={selected?.id} />
        </div>
      ) : null}

      {selected || accounts.length === 0 ? <ConfigureRegistrar title="Twilio account settings" settingsHref={platformHref(goldId, `providers/twilio/configure${selected ? `?account=${selected.id}` : '?account=new'}`)}>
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
        { key: 'state', header: 'State', cell: (row) => <TenantHealthBadge health={localHealth(row)} /> },
        { key: 'subaccount', header: 'Subaccount', visibility:'card-only', cell: (row) => <span className="break-all font-mono text-xs">{row.externalAccountId ?? '—'}</span> },
        {
          key: 'account',
          header: 'Under account',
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
              !row.bindingId || row.bindingStatus === 'failed' ? <ProvisionTwilioForm organizationId={row.organizationId} providerAccountId={providerAccountId} /> : null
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
