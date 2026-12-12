import { pendingInvitation } from '@/lib/route/pending-invitation';
import { AuthDivider, AuthHeading, AuthSecondaryAction } from '@/features/sign-in/auth-parts';
import { CredentialsForm } from '@/features/sign-in/credentials-form';
import { GoogleAuthButton } from '@/features/sign-in/google-auth-button';
import { signUpAction } from '@/features/sign-in/sign-up-actions';
import { RETURN_PARAM, safeReturnPath, withReturnPath } from '@/lib/route/return-path';

export const metadata = { title: 'Create an account · GildOps' };

export default async function SignUpPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const returnPath = safeReturnPath((await searchParams)[RETURN_PARAM]);
  const invitation = await pendingInvitation();
  return (
    <>
      <AuthHeading title="Create an account">
        {invitation
          ? `Use ${invitation.email}, the address ${invitation.businessName} invited. We'll email you a code to confirm it, then bring you back to accept.`
          : null}
      </AuthHeading>

      <CredentialsForm
        action={signUpAction}
        fields="email-and-password"
        submitLabel="Create account"
        pendingLabel="Creating…"
        passwordAutoComplete="new-password"
        collectProfile
        confirmPassword
        defaultEmail={invitation?.email}
        returnPath={returnPath}
      />

      <AuthDivider />
      <GoogleAuthButton returnPath={returnPath} />

      <AuthSecondaryAction prompt="Already have an account?" href={withReturnPath('/login', returnPath)}>
        Log in
      </AuthSecondaryAction>
    </>
  );
}
