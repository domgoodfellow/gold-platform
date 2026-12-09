import { randomUUID } from 'node:crypto';
import type { ReactNode } from 'react';
import { Badge, Detail, DefinitionList } from '@/components/display/data';
import { Hint } from '@/components/controls/inputs';
import { SectionHeading } from '@/components/surfaces/section';
import { Card } from '@/components/surfaces/card';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import { MakeProviderAccountDefaultButton, ProviderAccountStatusControl, VerifyProviderAccountButton } from './provider-account-controls';
import { ProviderAccountForm } from './provider-account-form';
import { ProviderCredential } from './provider-credential';
import { credentialKindLabel, VERIFICATION_LABEL, verificationTone } from '../labels';

const when = (value:string|null) => value?new Date(value).toLocaleString():'Never';

/** The same credential, verification and lifecycle composition in every account settings surface. */
export function ProviderConfiguration({providerKey,account,accountForm,verificationDetails,defaultHint}: {
  providerKey:string; account?:ProviderAccount; accountForm?:ReactNode; verificationDetails?:ReactNode; defaultHint?:ReactNode;
}) {
  const form=accountForm??<ProviderAccountForm key={account?.id??'new'} providerKey={providerKey} account={account} />;
  if(!account)return <Card>{form}</Card>;
  return <div className="flex min-w-0 flex-col gap-(--page-gap)">
    <Card as="section" className="flex min-w-0 flex-col gap-3">
      <SectionHeading>Credential</SectionHeading>
      <DefinitionList>
        <Detail label="Credential">{account.credentialSetAt?<Badge>Stored</Badge>:<Badge>Not set</Badge>}</Detail>
        <Detail label="Type">{credentialKindLabel(account.credentialKind)}</Detail>
        <Detail label="Storage">Encrypted</Detail>
        <Detail label="Last replaced">{when(account.credentialSetAt)}</Detail>
        <Detail label="Verification"><Badge tone={verificationTone(account.verificationState)}>{VERIFICATION_LABEL[account.verificationState]}</Badge></Detail>
        <Detail label="Last checked">{when(account.lastVerifiedAt)}</Detail>
        {verificationDetails}
        {account.verificationError?<Detail label="Last error"><span className="block max-w-prose break-words [overflow-wrap:anywhere]">{account.verificationError}</span></Detail>:null}
      </DefinitionList>
      {account.credentialSetAt?<>
        <VerifyProviderAccountButton accountId={account.id} requestId={randomUUID()} />
        <ProviderCredential key={`${account.id}:${account.credentialSetAt}`} accountId={account.id} />
      </>:null}
    </Card>
    <Card as="section" className="flex min-w-0 flex-col gap-3">
      <SectionHeading>Account</SectionHeading>
      {form}
    </Card>
    <Card as="section" className="flex flex-col gap-3">
      <SectionHeading>Default account</SectionHeading>
      {defaultHint?<Hint>{defaultHint}</Hint>:null}
      {account.isDefault?<Badge>Default account</Badge>:account.status==='active'?<MakeProviderAccountDefaultButton accountId={account.id} />:null}
    </Card>
    <Card as="section" className="flex flex-col gap-3">
      <SectionHeading>Danger zone</SectionHeading>
      <ProviderAccountStatusControl accountId={account.id} status={account.status} />
    </Card>
  </div>;
}
