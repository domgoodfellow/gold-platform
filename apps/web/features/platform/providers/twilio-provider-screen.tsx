import { PROVIDERS_LABEL, platformAncestry, platformHref } from '@/lib/platform-navigation';
import Link from 'next/link';
import { Alert, AlertDescription, AlertTitle } from '@gold/ui/components/alert';
import { AppPage } from '@/components/layout/app-page';
import { ConfigureRegistrar } from '@/components/panels/configure-registrar';
import { PageHeader } from '@/components/headers/page-header';
import { SectionHeading } from '@/components/surfaces/section';
import { ButtonLink } from '@/components/controls/button';
import { Badge, DefinitionList, Detail } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { ViewNav } from '@/components/navigation/view-nav';
import { telephonyCredentialKinds } from '@/lib/adapters/telephony';
import type { ProviderOrganizationStanding } from '@/lib/domain/providers/accounts';
import { localHealth } from '@/lib/domain/providers/reconciliation';
import type { TwilioProviderModel } from '@/lib/application/platform/twilio-provider';
import { ReadinessBadge, TenantHealthBadge } from '@/features/platform/providers/health-badge';
import { ReconcileControl } from '@/features/platform/providers/twilio-account-controls';
import { TwilioConfiguration } from '@/features/platform/providers/twilio-configuration';
import { ProvisionTwilioForm } from '@/features/platform/organizations/forms';
import type { SubaccountInventoryResult } from '@/lib/domain/providers/telephony-management';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import { SubaccountInventoryView } from '@/features/platform/providers/subaccounts';

const TABS = [
  ['overview', 'Overview'],
  ['accounts', 'Accounts'],
  ['subaccounts', 'Subaccounts'],
  ['organizations', 'Organizations'],
] as const;
export type Tab = (typeof TABS)[number][0];

function when(value: string | null): string {
  return value ? new Date(value).toLocaleString() : '—';
}

type Inventory = { accountId: string; result: SubaccountInventoryResult | null; error: string | null; localBlocker?: boolean } | null;

export function TwilioProviderScreen({ goldId, tab, model, inventory }: { goldId: string; tab: Tab; model: TwilioProviderModel; inventory: Inventory }) {
  const { accounts, standings, readiness, primary, selected, blocker, attention, accountLabel, organizationNames,
    standingCountByAccount, activeBoundCount, unprovisionedCount, resourceTotal, bootstrapConfigured } = model;
  const accountContext = model.requestedAccountId ?? selected?.id;

  return (
    <AppPage>
      <PageHeader
        title="Twilio"
        crumbs={[...platformAncestry(goldId, 'providers'), { label: PROVIDERS_LABEL, href: platformHref(goldId, 'providers') }]}
        meta={
          <span className="inline-flex items-center gap-2">
            <ReadinessBadge state={readiness.state} />
            {readiness.summary}
          </span>
        }
        configure={Boolean(selected) || accounts.length === 0}
      />

      <ViewNav label="Twilio" current={tab} variant="line" views={TABS.map(([key, label]) => ({
        key, label, href: platformHref(goldId, `providers/twilio?tab=${key}${accountContext ? `&account=${encodeURIComponent(accountContext)}` : ''}`),
      }))} />

      {tab === 'overview' ? (
        <div className="flex flex-col gap-6">
          {readiness.reasons.length > 0 ? (
            <Alert variant={readiness.state === 'attention' ? 'destructive' : 'default'}>
              <AlertTitle>{readiness.summary}</AlertTitle>
              <AlertDescription>
                <ul className="list-disc pl-4">
                  {readiness.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          ) : null}

          <DefinitionList>
            <Detail label="Default GildOps account">{primary ? `${primary.label} · ${primary.externalAccountId ?? 'no SID'}` : 'None recorded'}</Detail>
            <Detail label="Credential type">{telephonyCredentialKinds().find((kind) => kind.key === primary?.credentialKind)?.label ?? '—'}</Detail>
            <Detail label="Last verified">{primary ? when(primary.lastVerifiedAt) : '—'}</Detail>
            <Detail label="Active calling accounts">{activeBoundCount}</Detail>
            <Detail label="Organizations not provisioned">{unprovisionedCount}</Detail>
            <Detail label="Resources beneath them">{resourceTotal}</Detail>
            <Detail label="Legacy credential">{bootstrapConfigured ? 'Present' : 'Not set'}</Detail>
          </DefinitionList>

          <section>
            <SectionHeading>Needs attention</SectionHeading>
            {attention.length === 0 ? (
              <p className="mt-2 text-sm text-muted">No organization is failing or differs from the provider.</p>
            ) : (
              <div className="mt-3">
                <TenantTable goldId={goldId} rows={attention} accountLabel={accountLabel} />
              </div>
            )}
          </section>
        </div>
      ) : null}

      {tab === 'accounts' ? (
        <div className="flex flex-col gap-4">
          <div>
            <ButtonLink href={platformHref(goldId, 'providers/twilio/configure?account=new')} size="small">
              Add account
            </ButtonLink>
          </div>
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
                    <span className="block font-mono text-xs text-muted-foreground">{account.externalAccountId ?? '—'}</span>
                  </div>
                ),
              },
              {
                key: 'credential',
                header: 'Credential',
                cell: (account) => (
                  <div>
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
                    {account.verificationError ? <span className="block text-xs text-danger">{account.verificationError}</span> : null}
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
              <AlertDescription>{inventory.error}</AlertDescription>
            </Alert>
          ) : inventory.result ? (
            <SubaccountInventoryView goldId={goldId} inventory={inventory.result} />
          ) : null}
        </div>
      ) : null}

      {tab === 'organizations' ? (
        <div className="flex flex-col gap-4">
          <SubaccountAccountPicker goldId={goldId} accounts={accounts} current={selected?.id ?? null} tab="organizations" />
          {selected && !blocker ? (
            <ReconcileControl
              accountId={selected.id}
              organizationNames={organizationNames}
              subaccountsHref={platformHref(goldId, `providers/twilio?tab=subaccounts&account=${selected.id}`)}
            />
          ) : (
            <p className="text-sm text-muted">{blocker}</p>
          )}
          <TenantTable goldId={goldId} rows={selected ? standings.filter((row) => !row.bindingId || row.providerAccountId === selected.id) : standings} accountLabel={accountLabel} withProvisioning={!blocker} providerAccountId={selected?.id} />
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
      empty="No organizations."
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
        { key: 'subaccount', header: 'Subaccount', cell: (row) => <span className="font-mono text-xs">{row.externalAccountId ?? '—'}</span> },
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
          cell: (row) => <span className="text-xs text-muted-foreground">{row.lastError ?? row.reconciliationDetail ?? '—'}</span>,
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
