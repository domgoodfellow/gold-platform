import { VerificationForm } from '@/features/sign-in/verification-form';
// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SidebarProvider } from '@/components/ui/sidebar';
import { AccountMenu } from '@/components/navigation/account-menu';
import { PersonalProfileForm, EmailAddressCard } from '@/features/account/profile-form';
import { changeEmailAction, changePasswordAction, updateProfileAction } from '@/features/account/actions';
import { ChangePasswordDialog } from '@/features/account/change-password-form';

vi.mock('@/features/sign-in/verify-email-actions', () => ({
  verifyEmailAction: vi.fn(async () => ({ error: 'That code is invalid, expired, or already used. Request a new code.' })),
  resendEmailAction: vi.fn(async () => ({ error: null, message: 'A new code is on its way.' })),
}));

vi.mock('next/navigation', () => ({ usePathname: () => '/organizations/8b1f0a1e-5d4c-4b7e-9a3f-1c2d3e4f5a6b/home' }));
vi.mock('@/features/account/actions', () => ({
  updateProfileAction: vi.fn(async () => ({ error: null, message: 'Profile saved.' })),
  changeEmailAction: vi.fn(async () => ({ error: null, message: 'Check both addresses.' })),
  requestEmailCodeAction: vi.fn(async () => ({ error: null, message: 'Code sent to current email.' })),
  changePasswordAction: vi.fn(async () => ({ error: null, message: 'Password changed.' })),
  requestPasswordCodeAction: vi.fn(async () => ({ error: null, message: 'Verification code sent.' })),
}));

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) });
});

describe('Settings interactions', () => {
  it('opens and closes the account menu with pressed state, and returns focus on Escape', async () => {
    // The expanded desktop sidebar: jsdom's default 1024px is the tablet width, where the sidebar starts as the icon rail.
    vi.stubGlobal('innerWidth', 1440);
    const user = userEvent.setup();
    render(<TooltipProvider><SidebarProvider><AccountMenu email="person@example.test" signOutAction={vi.fn()} /></SidebarProvider></TooltipProvider>);
    const trigger = screen.getByRole('button', { name: /person@example.test/ });
    expect(trigger).toHaveAttribute('data-state', 'closed');
    const chevron = trigger.querySelector('svg');
    expect(chevron).toHaveClass('group-data-[state=open]/account-menu:rotate-180');
    await user.click(trigger);
    expect(trigger).toHaveAttribute('data-state', 'open');
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toHaveAttribute('href', '/organizations/8b1f0a1e-5d4c-4b7e-9a3f-1c2d3e4f5a6b/settings');
    await user.keyboard('{Escape}');
    expect(trigger).toHaveAttribute('data-state', 'closed');
    expect(trigger).toHaveFocus();
  });
  it('opens the password change in a dialog, with current-password and new-password autocomplete separate', async () => {
    render(<ChangePasswordDialog />);
    expect(screen.queryByLabelText('Current password')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    expect(screen.getByLabelText('Current password')).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByLabelText('New password')).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText('New password')).toHaveAttribute('minlength', '15');
    expect(screen.getByLabelText('Confirm new password')).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.queryByLabelText('Verification code')).toBeNull();
  });
  it('asks for a code only when the change needs one, and keeps what was typed', async () => {
    vi.mocked(changePasswordAction).mockResolvedValueOnce({ error: 'Enter a code sent to your email to continue.', needsCode: true });
    const user = userEvent.setup();
    render(<ChangePasswordDialog />);
    await user.click(screen.getByRole('button', { name: 'Change password' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Current password'), 'current-password-1');
    await user.type(dialog.getByLabelText('New password'), 'a-new-long-password');
    await user.type(dialog.getByLabelText('Confirm new password'), 'a-new-long-password');
    await user.click(dialog.getByRole('button', { name: 'Change password' }));
    await user.type(await dialog.findByLabelText('Verification code'), '123456');
    expect(dialog.getByLabelText('New password')).toHaveValue('a-new-long-password');
    await user.click(dialog.getByRole('button', { name: 'Send code' }));
    expect(await dialog.findByText('Verification code sent.')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Change password' }));
    expect(await dialog.findByText('Use your new password the next time you sign in.')).toHaveAttribute('role', 'status');
    expect(vi.mocked(changePasswordAction).mock.calls.at(-1)![1].get('nonce')).toBe('123456');
  });
});


describe('email verification interactions', () => {
  it('supports code autocomplete, rejected codes and requesting another', async () => {
    const user = userEvent.setup();
    render(<VerificationForm />);
    const code = screen.getByLabelText('Verification code');
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    await user.type(code, '123456');
    await user.click(screen.getByRole('button', { name: 'Verify email' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid, expired, or already used');
    await user.click(screen.getByRole('button', { name: 'Resend code' }));
    expect(await screen.findByRole('status')).toHaveTextContent('A new code is on its way.');
  });
});

const profile = { given_name: 'Pat', family_name: 'Lee', preferred_name: 'Patty', avatar: null, locale: 'en', timezone: 'UTC',
  phone_e164: null, address_line_1: null, address_line_2: null, city: null, administrative_area: null, postal_code: null, country_code: null };

describe('composed account profile', () => {
  it('renders avatar, names, optional contact and regional fields, each a choice rather than a code', () => {
    render(<PersonalProfileForm profile={profile} />);
    for (const label of ['Given name', 'Family name', 'Preferred name', 'Phone number', 'Address line 1', 'Address line 2', 'City', 'Province / State / Region', 'Postal code', 'Country', 'Language', 'Time zone']) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.getByLabelText('Given name')).toHaveValue('Pat');
    expect(screen.getByLabelText('Family name')).toHaveValue('Lee');
    expect(screen.getByLabelText('Preferred name')).toHaveValue('Patty');
    expect(screen.queryByLabelText('Avatar URL')).not.toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Profile photo for Patty' })).toHaveTextContent('P');
    expect(screen.queryByLabelText('Email')).toBeNull();
    expect(screen.getByLabelText('Phone number')).toHaveAttribute('autocomplete', 'tel');
    expect(screen.getByLabelText('Country')).toHaveTextContent('Not set');
    expect(screen.getByLabelText('Language')).toHaveTextContent('English');
    expect(screen.getByLabelText('Time zone')).toHaveTextContent('UTC');
    expect(screen.getByRole('form', { name: 'Personal profile' })).toContainElement(screen.getByRole('button', { name: 'Save profile' }));
  });
  it('submits contact and preferences together, omits avatar and Auth email, and announces success', async () => {
    const user = userEvent.setup();
    render(<PersonalProfileForm profile={profile} />);
    await user.type(screen.getByLabelText('City'), 'Kyoto');
    await user.click(screen.getByRole('button', { name: 'Save profile' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Profile saved.');
    const submitted = vi.mocked(updateProfileAction).mock.calls.at(-1)![1];
    expect(submitted.get('city')).toBe('Kyoto');
    expect(submitted.get('locale')).toBe('en');
    expect(submitted.has('email')).toBe(false);
    expect(submitted.has('avatar')).toBe(false);
  });
  it('changes the sign-in email in a dialog: a code to the current address, then the new one', async () => {
    const user = userEvent.setup();
    render(<EmailAddressCard email="pat@example.test" pendingEmail="next@example.test" />);
    expect(screen.getByText('pat@example.test')).toBeInTheDocument();
    expect(screen.getByText('Waiting for you to confirm next@example.test')).toBeInTheDocument();
    expect(screen.queryByLabelText('New email address')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Change sign-in email' }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByLabelText('New email address')).toBeNull();
    await user.click(dialog.getByRole('button', { name: 'Send code' }));
    await user.type(await dialog.findByLabelText('Code from your current email'), '123456');
    await user.type(dialog.getByLabelText('New email address'), 'new@example.test');
    await user.click(dialog.getByRole('button', { name: 'Change email' }));
    expect(await dialog.findByText('Check both addresses.')).toHaveAttribute('role', 'status');
    const submitted = vi.mocked(changeEmailAction).mock.calls.at(-1)![1];
    expect([submitted.get('code'), submitted.get('email')]).toEqual(['123456', 'new@example.test']);
  });
});
