// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProviderCredential } from '@/features/platform/providers/accounts/provider-credential';
import { ProviderAccountStatusControl } from '@/features/platform/providers/accounts/provider-account-controls';
import { ProviderConfiguration } from '@/features/platform/providers/accounts/provider-configuration';
import type { ProviderAccount } from '@/lib/domain/providers/accounts';

const api = vi.hoisted(() => ({ reveal: vi.fn(), status: vi.fn() }));
vi.mock('@/app/organizations/[organizationId]/administration/providers/[providerKey]/actions', () => ({
  revealProviderCredentialAction: api.reveal,
  setProviderAccountStatusAction: api.status,
  makeProviderAccountDefaultAction: vi.fn(),
  verifyProviderAccountAction: vi.fn(),
  saveProviderAccountAction: vi.fn(),
}));
beforeEach(() => { api.reveal.mockReset(); api.status.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('provider credential disclosure', () => {
  it('loads only dots, requests on Reveal, and clears the value on Hide', async () => {
    api.reveal.mockResolvedValue({ secret: 'synthetic-account-key', error: null });
    render(<ProviderCredential accountId="account" />);
    expect(screen.getByRole('textbox')).toHaveValue('••••••••••••');
    expect(api.reveal).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }));
    expect(await screen.findByRole('button', { name: 'Hide' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('textbox')).toHaveValue('synthetic-account-key');
    expect(api.reveal).toHaveBeenCalledWith('account');
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.getByRole('textbox')).toHaveValue('••••••••••••');
    expect(document.body.innerHTML).not.toContain('synthetic-account-key');
  });

  it('clears after 30 seconds, on Escape, and when the window loses focus', async () => {
    api.reveal.mockResolvedValue({ secret: 'synthetic-account-key', error: null });
    render(<ProviderCredential accountId="account" />);
    for (const hide of ['timeout', 'escape', 'blur']) {
      fireEvent.click(screen.getByRole('button', { name: 'Reveal' }));
      await screen.findByRole('button', { name: 'Hide' });
      if (hide === 'timeout') {
        // Trigger the effect's actual timer without waiting in real time.
        fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
        vi.useFakeTimers();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Reveal' })); });
        act(() => vi.advanceTimersByTime(30_000));
        vi.useRealTimers();
      } else if (hide === 'escape') fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
      else fireEvent(window, new Event('blur'));
      expect(screen.getByRole('textbox')).toHaveValue('••••••••••••');
    }
  });

  it('does not display a late response after blur, and refetches on the next Reveal', async () => {
    let finish!: (value: { secret: string; error: null }) => void;
    api.reveal.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    render(<ProviderCredential accountId="account" />);
    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }));
    fireEvent(window, new Event('blur'));
    await act(async () => finish({ secret: 'late-key', error: null }));
    expect(screen.getByRole('textbox')).toHaveValue('••••••••••••');
    api.reveal.mockResolvedValue({ secret: 'new-key', error: null });
    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }));
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('new-key'));
    expect(api.reveal).toHaveBeenCalledTimes(2);
  });

  it('keeps the value hidden on refusal', async () => {
    api.reveal.mockResolvedValue({ secret: null, error: 'Access denied.' });
    render(<ProviderCredential accountId="account" />);
    fireEvent.click(screen.getByRole('button', { name: 'Reveal' }));
    expect(await screen.findByText('Access denied.')).toBeVisible();
    expect(screen.getByRole('textbox')).toHaveValue('••••••••••••');
  });

  it('discards another account\'s unsaved label and replacement credential when switching records', () => {
    const account: ProviderAccount = {id:'first',providerKey:'openai',label:'First account',externalAccountId:null,
      credentialKind:'api_key',credentialIdentifier:null,credentialSetAt:'2026-12-01',status:'active',
      verificationState:'unverified',lastVerifiedAt:null,verificationError:null,isDefault:false,metadata:{},createdAt:'',updatedAt:''};
    const {rerender} = render(<ProviderConfiguration providerKey="openai" account={account} />);
    fireEvent.change(screen.getByLabelText('Account label'), {target:{value:'Unsaved first label'}});
    fireEvent.change(screen.getByLabelText('Replace credential'), {target:{value:'unsaved-first-credential'}});
    rerender(<ProviderConfiguration providerKey="openai" account={{...account,id:'second',label:'Second account'}} />);
    expect(screen.getByLabelText('Account label')).toHaveValue('Second account');
    expect(screen.getByLabelText('Replace credential')).toHaveValue('');
    expect(api.reveal).not.toHaveBeenCalled();
  });

  it('does not disable an account until its shared confirmation is submitted', async () => {
    api.status.mockResolvedValue({ error: null, done: true });
    render(<ProviderAccountStatusControl accountId="account" status="active" />);
    fireEvent.click(screen.getByRole('button', { name: 'Disable account' }));
    expect(screen.getByRole('dialog')).toBeVisible();
    expect(api.status).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.status).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Disable account' }));
    const confirm = screen.getAllByRole('button', { name: 'Disable account' }).at(-1)!;
    fireEvent.click(confirm);
    await waitFor(() => expect(api.status).toHaveBeenCalledTimes(1));
    const form = api.status.mock.calls[0][1] as FormData;
    expect(form.get('accountId')).toBe('account');
    expect(form.get('status')).toBe('disabled');
  });
});
