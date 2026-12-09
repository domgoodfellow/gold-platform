import { SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import { Badge, Detail, DefinitionList } from '@/components/display/data';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import { ACCOUNT_STATUS_LABEL, VERIFICATION_LABEL, verificationTone } from '../labels';

/**
 * The read-only fact a Provider's Overview shows about its account — never the form. Editing
 * happens in the Configure drawer (`ProviderConfiguration`), which this links to only through the
 * page's own `PageHeader configure` trigger; this component holds no action of its own.
 */
export function ProviderAccountSummary({ account }: { account: ProviderAccount | null }) {
  return (
    <Card as="section">
      <SectionHeading>Account</SectionHeading>
      {account ? (
        <DefinitionList>
          <Detail label="Label">{account.label}</Detail>
          <Detail label="Credential">{account.credentialSetAt ? <Badge>Set</Badge> : <Badge tone="neutral">Not set</Badge>}</Detail>
          <Detail label="Credential verification">
            <Badge tone={verificationTone(account.verificationState)}>{VERIFICATION_LABEL[account.verificationState]}</Badge>
          </Detail>
          <Detail label="Status">
            <Badge tone={account.status === 'active' ? 'success' : 'neutral'}>{ACCOUNT_STATUS_LABEL[account.status]}</Badge>
          </Detail>
        </DefinitionList>
      ) : (
        <p className="mt-2 text-sm text-muted">Add an account to begin.</p>
      )}
    </Card>
  );
}
