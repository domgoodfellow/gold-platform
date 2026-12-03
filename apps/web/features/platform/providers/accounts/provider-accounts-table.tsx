import { ButtonLink } from '@/components/controls/button';
import { Badge } from '@/components/display/data';
import { DataTable } from '@/components/display/table';
import { platformHref } from '@/lib/platform-navigation';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';

/** Shared account collection for providers with a supported account adapter. Metadata only. */
export function ProviderAccountsTable({ goldId, providerKey, accounts }: { goldId: string; providerKey: string; accounts: ProviderAccount[] }) {
  return <DataTable rows={accounts} rowKey={(account) => account.id} empty="No accounts recorded."
    columns={[
      { key: 'label', header: 'Account', emphasis: 'primary', cell: (account) => <span className="block max-w-64 whitespace-normal break-words [overflow-wrap:anywhere]">{account.label}{account.isDefault ? <Badge className="ml-2">Default</Badge> : null}</span> },
      { key: 'credential', header: 'Credential', cell: (account) => account.credentialSetAt ? 'Stored' : 'Not set' },
      { key: 'verification', header: 'Verification', cell: (account) => <Badge tone={account.verificationState === 'failed' ? 'danger' : account.verificationState === 'verified' ? 'success' : 'neutral'}>{account.verificationState === 'verified' ? 'Verified' : account.verificationState === 'failed' ? 'Failed' : 'Not verified'}</Badge> },
      { key: 'status', header: 'Status', cell: (account) => account.status === 'active' ? 'Active' : 'Disabled' },
    ]}
    actions={(account) => <ButtonLink size="small" tone="secondary" href={platformHref(goldId, `providers/${providerKey}/configure?account=${account.id}`)}>Edit account</ButtonLink>} />;
}
