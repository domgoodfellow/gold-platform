import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const WEB = fileURLToPath(new URL('../../../', import.meta.url));
const read = (relative: string) => readFileSync(join(WEB, relative), 'utf8');

describe('the credential screens share one composition', () => {
  const layout = read('app/(sign-in)/layout.tsx');
  const form = read('features/sign-in/credentials-form.tsx');

  it('holds every screen in one bounded, bordered surface', () => {
    expect(layout).toMatch(/w-full max-w-sm/);
    expect(layout).toMatch(/border border-border/);
  });

  it('has no ambient background: the light pillar and its three.js dependency are gone', () => {
    expect(existsSync(join(WEB, 'components/auth/light-pillar.tsx'))).toBe(false);
    expect(existsSync(join(WEB, 'components/auth/auth-background.tsx'))).toBe(false);
    expect(layout).not.toMatch(/Background|Pillar/);
  });

  it('puts Forgot password in the Password label row, and only where the caller asks', () => {
    expect(form).toMatch(/recoveryHref\?: string/);
    expect(form).toMatch(/htmlFor="password">Password<[\s\S]*?Forgot password\?/);
    expect(read('app/(sign-in)/login/page.tsx')).toMatch(/recoveryHref="\/forgot-password"/);
    // Sign-up has nothing to recover, and the settings password change is already signed in.
    expect(read('app/(sign-in)/sign-up/page.tsx')).not.toMatch(/recoveryHref/);
    expect(read('app/settings/account/security/page.tsx')).not.toMatch(/recoveryHref/);
  });

  it('separates Google from the credential form and offers sign-up as a secondary action', () => {
    const login = read('app/(sign-in)/login/page.tsx');
    expect(login.indexOf('<AuthDivider')).toBeGreaterThan(login.indexOf('<CredentialsForm'));
    expect(login.indexOf('<GoogleAuthButton')).toBeGreaterThan(login.indexOf('<AuthDivider'));
    // The secondary action keeps the page the person asked for (`return-path.ts`).
    expect(login).toMatch(/href=\{withReturnPath\('\/sign-up', returnPath\)\}/);
    expect(read('features/sign-in/google-auth-button.tsx')).toMatch(/Continue with Google/);
    expect(read('app/(sign-in)/sign-up/page.tsx')).toMatch(/<GoogleAuthButton/);
    expect(read('app/(sign-in)/sign-up/page.tsx')).toMatch(/href=\{withReturnPath\('\/login', returnPath\)\}/);
  });

  it('keeps the autocomplete hints a password manager reads', () => {
    expect(form).toMatch(/autoComplete="email"/);
    expect(form).toMatch(/autoComplete=\{passwordAutoComplete\}/);
    expect(form).toMatch(/name="passwordConfirmation"[^>]*autoComplete="new-password"/);
    expect(read('app/(sign-in)/login/page.tsx')).toMatch(/passwordAutoComplete="current-password"/);
    expect(read('app/(sign-in)/sign-up/page.tsx')).toMatch(/passwordAutoComplete="new-password"/);
    expect(read('app/(sign-in)/reset-password/page.tsx')).toMatch(/passwordAutoComplete="new-password"/);
  });

  it('keeps the error alert and the pending state, and each screen its own action', () => {
    expect(form).toMatch(/<FormError>/);
    expect(form).toMatch(/disabled=\{pending\}/);
    const actions: Record<string, string> = {
      'login': 'logInAction',
      'sign-up': 'signUpAction',
      'forgot-password': 'forgotPasswordAction',
      'reset-password': 'resetPasswordAction',
    };
    for (const [route, action] of Object.entries(actions)) {
      expect(read(`app/(sign-in)/${route}/page.tsx`), route).toMatch(new RegExp(`action=\\{${action}\\}`));
      expect(read(`app/(sign-in)/${route}/page.tsx`), route).toMatch(/<AuthHeading/);
    }
  });
});

describe('demo sign-in exists only for next dev against a local Supabase', () => {
  const login = read('app/(sign-in)/login/page.tsx');

  it('gates the demo buttons on the development Supabase target before drawing them', () => {
    expect(login).toMatch(/if \(developmentSupabaseTarget\(\) !== 'local'\) return null;[\s\S]*<DemoAccountButtons/);
  });

  it('signs demo accounts in through the same log-in action as the form, with no route of its own', () => {
    expect(login).toMatch(/<DemoAccountButtons action=\{logInAction\}/);
  });

  it('marks a development server reading hosted data in the organization header', () => {
    expect(read('features/shell/organization-shell.tsx')).toMatch(/hostedData=\{developmentSupabaseTarget\(\) === 'hosted'\}/);
    expect(read('features/shell/org-shell.tsx')).toMatch(/hostedData \? <Badge[^>]*>HOSTED DATA<\/Badge>/);
  });
});
