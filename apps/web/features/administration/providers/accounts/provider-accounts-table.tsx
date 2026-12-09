import { ButtonLink } from '@/components/controls/button';
import { CopyField } from '@/components/controls/copy-field';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { platformHref } from '@/lib/navigation/administration';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import { ACCOUNT_STATUS_LABEL, credentialKindLabel, VERIFICATION_LABEL, verificationTone } from '../labels';

const when = (value: string | null) => (value ? new Date(value).toLocaleString() : 'Never');

/**
 * The one account collection for every provider with a supported account adapter, Twilio included.
 * Metadata only. Edit account opens the page's own settings drawer for that account; the drawer
 * links to its full settings page.
 */
export function ProviderAccountsTable({ goldId, providerKey, accounts, organizationCounts, editHref }: {
  goldId: string;
  providerKey: string;
  accounts: ProviderAccount[];
  /** Organizations recorded under each account, where the provider binds organizations to accounts. */
  organizationCounts?: ReadonlyMap<string, number>;
  /** Where Edit account opens the drawer; by default the provider's own page with that account selected. */
  editHref?: (accountId: string) => string;
}) {
  const edit = editHref ?? ((accountId: string) => platformHref(goldId, `providers/${providerKey}?account=${accountId}&configure=1`));
  return <DataTable rows={accounts} rowKey={(account) => account.id} empty="No accounts recorded."
    columns={[
      { key: 'label', header: 'Account', emphasis: 'primary', cell: (account) => <div className="max-w-64 whitespace-normal break-words [overflow-wrap:anywhere]">
        <span className="font-medium">{account.label}</span>{account.isDefault ? <Badge className="ml-2">Default</Badge> : null}
        {account.externalAccountId ? <CopyField value={account.externalAccountId} label="External account ID" size="small" mono masked /> : null}
      </div> },
      { key: 'credential', header: 'Credential', cell: (account) => <div className="max-w-48 whitespace-normal">
        {account.credentialSetAt ? 'Stored' : 'Not set'}
        <span className="block text-xs text-muted-foreground">{credentialKindLabel(account.credentialKind)}</span>
      </div> },
      { key: 'verification', header: 'Verification', cell: (account) => <div className="max-w-56 whitespace-normal">
        <Badge tone={verificationTone(account.verificationState)}>{VERIFICATION_LABEL[account.verificationState]}</Badge>
        {account.verificationError ? <span className="mt-1 line-clamp-2 block break-words text-xs text-danger [overflow-wrap:anywhere]">{account.verificationError}</span> : null}
      </div> },
      { key: 'status', header: 'Status', cell: (account) => ACCOUNT_STATUS_LABEL[account.status] },
      { key: 'verified', header: 'Last verified', visibility: 'card-only', cell: (account) => when(account.lastVerifiedAt) },
      ...(organizationCounts ? [{ key: 'organizations', header: 'Organizations', numeric: true, cell: (account: ProviderAccount) => organizationCounts.get(account.id) ?? 0 }] : []),
    ]}
    actions={(account) => <ButtonLink size="small" tone="secondary" href={edit(account.id)} aria-label={`Edit ${account.label}`}>Edit account</ButtonLink>} />;
}
