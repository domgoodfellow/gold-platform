import { Detail } from '@/components/display/data';
import { telephonyCredentialKinds } from '@/lib/adapters/telephony';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';
import { ProviderConfiguration } from './accounts/provider-configuration';
import { TwilioAccountForm } from './twilio-account-form';

/** Telephony identity fields inside the shared account security and lifecycle composition. */
export function TwilioConfiguration({account}:{account?:ProviderAccount}) {
  return <ProviderConfiguration providerKey="twilio" account={account}
    accountForm={<TwilioAccountForm key={account?.id??'new'} kinds={telephonyCredentialKinds()} account={account} />}
    verificationDetails={typeof account?.metadata.signing_secrets_readable==='boolean'?<Detail label="Can finish calling accounts">
      {account.metadata.signing_secrets_readable?'Yes':'Twilio withholds signing secrets from API keys. Replace the credential with the account Auth Token.'}
    </Detail>:null}
    defaultHint="The default is used when no parent is selected. Existing organizations keep their recorded parent." />;
}
