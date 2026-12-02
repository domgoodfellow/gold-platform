import { Badge, Detail, DefinitionList } from '@/components/display/data';
import { GroupHeading } from '@/components/surfaces/section';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import {
  MakeProviderAccountDefaultButton,
  ProviderAccountStatusControl,
  VerifyProviderAccountButton,
} from './provider-account-controls';
import { ProviderAccountForm } from './provider-account-form';
import { ProviderCredential } from './provider-credential';

function when(value: string | null): string {
  return value ? new Date(value).toLocaleString() : 'Never';
}

/**
 * Shared account settings for providers using the generic credential adapter. Both the Configure
 * drawer and the full settings route render these fields and commands. Organization provisioning
 * and runtime assignments retain their own domain commands.
 */

export function ProviderConfiguration({
  providerKey,
  account,
}: {
  providerKey: string;
  account?: ProviderAccount;
}) {
  if (!account) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <GroupHeading>Add a GildOps account</GroupHeading>
        </div>
        <ProviderAccountForm providerKey={providerKey} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <GroupHeading>Account</GroupHeading>
        <ProviderAccountForm key={account.id} providerKey={providerKey} account={account} />
      </section>

      <section className="flex flex-col gap-3">
        <GroupHeading>Credential</GroupHeading>
        <DefinitionList>
          <Detail label="Stored">{account.credentialSetAt ? <Badge>Set</Badge> : <Badge>None</Badge>}</Detail>
          <Detail label="Last set or replaced">{when(account.credentialSetAt)}</Detail>
        </DefinitionList>
        {account.credentialSetAt ? <ProviderCredential key={`${account.id}:${account.credentialSetAt}`} accountId={account.id} /> : null}
      </section>

      <section className="flex flex-col gap-3">
        <GroupHeading>Verification</GroupHeading>
        <DefinitionList>
          <Detail label="State">{account.verificationState}</Detail>
          <Detail label="Last checked">{when(account.lastVerifiedAt)}</Detail>
          {account.verificationError ? <Detail label="Last error">{account.verificationError}</Detail> : null}
        </DefinitionList>
        {account.credentialSetAt ? <VerifyProviderAccountButton accountId={account.id} /> : null}
      </section>

      <section className="flex flex-col gap-3">
        <GroupHeading>Default</GroupHeading>
        {account.isDefault ? (
          <Badge>Default account</Badge>
        ) : account.status === 'active' ? (
          <MakeProviderAccountDefaultButton accountId={account.id} />
        ) : null}
      </section>

      <section className="flex flex-col gap-3 border-t border-border pt-4">
        <GroupHeading>Danger zone</GroupHeading>
        <ProviderAccountStatusControl accountId={account.id} status={account.status} />
      </section>
    </div>
  );
}
