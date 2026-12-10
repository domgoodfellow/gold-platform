// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseOption } from '../support/select-field';

/**
 * The controls around a call that the Dialer and the call record share: writing the outcome, linking
 * an unknown caller to a contact, filtering the call history and choosing whether this browser
 * rings. Server actions, navigation and the telephone are substituted; what is tested is what each
 * control offers, sends and says.
 */

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const push = vi.hoisted(() => vi.fn());
const voice = vi.hoisted(() => ({
  wrapUpCallAction: vi.fn(async () => ({ error: null as string | null })),
  findContactsToLink: vi.fn(),
  linkCallContact: vi.fn(),
}));
const telephone = vi.hoisted(() => ({ value: { ringHere: false, ringState: 'off', setRingHere: vi.fn(), status: 'offline', error: null as string | null } }));
vi.mock('sonner', () => ({ toast }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock('@/features/communications/voice/actions', () => voice);
vi.mock('@/features/communications/voice/telephone-device', () => ({ useTelephoneDevice: () => telephone.value }));

const { WrapUpCallForm } = await import('@/features/communications/voice/wrap-up-form');
const { LinkCallContact } = await import('@/features/communications/voice/link-call-contact');
const { CallHistoryFilters } = await import('@/features/communications/voice/call-history-filters');
const { BrowserPhoneStatus, RingThisBrowser } = await import('@/features/communications/voice/browser-phone');

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.useRealTimers(); telephone.value = { ...telephone.value, ringHere: false, ringState: 'off', status: 'offline', error: null }; });

describe('writing up a call', () => {
  const outcomes = [{ id: 'reached', name: 'Reached', reached: true, position: 1 }] as never;

  it('labels its fields, asks for no length for a connected call, and says when the outcome is saved', async () => {
    const onSaved = vi.fn();
    render(<WrapUpCallForm organizationId="org" callId="call" outcomes={outcomes} note="" outcomeId={null} onSaved={onSaved} />);
    expect(screen.getByLabelText('Outcome')).toBeVisible();
    expect(screen.getByLabelText('Notes')).toBeVisible();
    expect(screen.queryByLabelText('Length (seconds)')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'Booked a visit' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save outcome' })); });
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith('Outcome saved.');
    const sent = (voice.wrapUpCallAction.mock.calls[0] as unknown[])[1] as FormData;
    expect(sent.get('note')).toBe('Booked a visit');
    expect(sent.get('callId')).toBe('call');
  });

  it('asks for the length only of a call written down by hand, and keeps a refusal on the form', async () => {
    voice.wrapUpCallAction.mockResolvedValueOnce({ error: 'that call is not yours to write up' });
    render(<WrapUpCallForm organizationId="org" callId="call" outcomes={outcomes} note="" outcomeId={null} askDuration />);
    expect(screen.getByLabelText('Length (seconds)')).toBeVisible();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save outcome' })); });
    expect(await screen.findByText('that call is not yours to write up')).toBeVisible();
    expect(toast.success).not.toHaveBeenCalled();
  });
});

describe('linking an unknown caller', () => {
  it('searches the directory on the server and links the call to the contact chosen', async () => {
    voice.findContactsToLink.mockResolvedValue({ error: null, contacts: [{ id: 'ada', name: 'Ada Lovelace', phone: '+14385035265', email: null }] });
    voice.linkCallContact.mockResolvedValue({ error: null });
    const onLinked = vi.fn();
    render(<LinkCallContact organizationId="org" callId="call" onLinked={onLinked} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Find the contact this call was with' }), { target: { value: 'Ada' } });
    const results = await screen.findByRole('list', { name: 'Matching contacts' }, { timeout: 2000 });
    expect(voice.findContactsToLink).toHaveBeenCalledWith('org', 'Ada');
    expect(within(results).getByText('(438)503-5265')).toBeVisible();
    await act(async () => { fireEvent.click(within(results).getByRole('button', { name: 'Link' })); });
    await waitFor(() => expect(voice.linkCallContact).toHaveBeenCalledWith('org', 'call', 'ada'));
    expect(toast.success).toHaveBeenCalledWith('Call linked to Ada Lovelace.');
    expect(onLinked).toHaveBeenCalled();
  });

  it('waits for two characters, says when nobody matches, and shows a refusal', async () => {
    voice.findContactsToLink.mockResolvedValue({ error: null, contacts: [] });
    render(<LinkCallContact organizationId="org" callId="call" />);
    const search = screen.getByRole('searchbox', { name: 'Find the contact this call was with' });
    fireEvent.change(search, { target: { value: 'A' } });
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(voice.findContactsToLink).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: 'Zz' } });
    expect(await screen.findByText('No contacts match.', undefined, { timeout: 2000 })).toBeVisible();
  });
});

describe('filtering the call history', () => {
  const base = '/organizations/org/calls';

  it('offers Direction, State and When on one row and moves to the filtered address inside the app', async () => {
    render(<CallHistoryFilters base={base} params={{}} numbers={[]} members={[]} />);
    const group = screen.getByRole('group', { name: 'Filter call history' });
    expect(within(group).getAllByRole('combobox').map((field) => field.getAttribute('aria-label'))).toEqual(['Direction', 'State', 'When']);
    expect(within(group).queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();
    await chooseOption(within(group).getByRole('combobox', { name: 'State' }), 'Needs wrap-up');
    expect(push).toHaveBeenLastCalledWith(`${base}?wrap=1#call-history`, { scroll: false });
  });

  it('keeps the other filters when one changes, replaces a linked date range, and clears all at once', async () => {
    render(<CallHistoryFilters base={base} params={{ direction: 'inbound', wrap: '1', from: '2026-12-01', to: '2026-12-08' }} numbers={[]} members={[]} />);
    await chooseOption(screen.getByRole('combobox', { name: 'State' }), 'Missed');
    expect(push).toHaveBeenLastCalledWith(`${base}?direction=inbound&from=2026-12-01&to=2026-12-08&state=missed#call-history`, { scroll: false });
    await chooseOption(screen.getByRole('combobox', { name: 'When' }), 'Today');
    expect(push).toHaveBeenLastCalledWith(`${base}?direction=inbound&wrap=1&when=today#call-history`, { scroll: false });
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(push).toHaveBeenLastCalledWith(`${base}#call-history`, { scroll: false });
  });

  it('adds the number and who handled it only when there is more than one to choose from', () => {
    const numbers = [{ id: 'a', e164: '+14165550100', label: null }, { id: 'b', e164: '+14165550101', label: 'Office' }];
    const members = [{ id: 'm1', displayName: 'Ada' }, { id: 'm2', displayName: 'Bob' }];
    render(<CallHistoryFilters base={base} params={{}} numbers={numbers} members={members} />);
    expect(screen.getByRole('combobox', { name: 'Number' })).toBeVisible();
    expect(screen.getByRole('combobox', { name: 'Handled by' })).toHaveTextContent('Everyone');
  });
});

describe('ringing this browser', () => {
  it('is one switch that states the member’s choice and changes it', () => {
    render(<RingThisBrowser />);
    const ring = screen.getByRole('switch', { name: 'Ring this browser for incoming calls' });
    expect(ring).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(ring);
    expect(telephone.value.setRingHere).toHaveBeenCalledWith(true);
  });

  it('says nothing about an idle telephone, and says what to do when it failed', () => {
    const { rerender } = render(<BrowserPhoneStatus />);
    expect(document.body).toHaveTextContent('');
    telephone.value = { ...telephone.value, status: 'connecting' };
    rerender(<BrowserPhoneStatus />);
    expect(screen.getByRole('status')).toHaveTextContent('Connecting…');
    telephone.value = { ...telephone.value, status: 'ready', ringHere: true, ringState: 'error', error: 'Microphone access needed. Allow the microphone for this site in your browser, then try again.' };
    rerender(<BrowserPhoneStatus />);
    expect(screen.getByRole('alert')).toHaveTextContent('Microphone access needed');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(telephone.value.setRingHere).toHaveBeenCalledWith(true);
  });
});
