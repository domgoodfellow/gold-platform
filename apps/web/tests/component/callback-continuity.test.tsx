// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DialerWorkspace } from '@/features/communications/voice/dialer-workspace';
import { NewCallForm } from '@/features/communications/voice/new-call-form';
import { CreateCallContact } from '@/features/communications/voice/create-call-contact';
import { CallHistoryCallBack } from '@/features/communications/voice/call-history-call-back';
import { DialerPopoutContext } from '@/features/communications/voice/dialer-popout-context';
import { resetCallingSessions } from '@/features/communications/voice/calling-session';
import type { CallingOptions, OutboundLine } from '@/lib/application/communications/calling-options';
import type { DialerQueueEntry } from '@/lib/application/communications/dialer-queue';
import type { CallListCounts } from '@/lib/domain/tasks/call-list-views';
import { chooseOption } from '../support/select-field';

/**
 * A callback's task travels with its number: from the call list into the call, into the pop-out
 * window and back, and is dropped the moment another caller is chosen or another number typed.
 * Auto-advance says how many calls it leaves to be chosen by hand. Create and link offers the
 * contacts already holding the number before creating another. The server is a stand-in here;
 * `callback-attempts-and-contacts.test.ts` holds the database to the same rules.
 */

const actions = vi.hoisted(() => ({
  removeFromCallListAction: vi.fn(), loadCallListAction: vi.fn(), nextCallListEntryAction: vi.fn(), callListEntryAction: vi.fn(),
  completeCallTaskAction: vi.fn(), rescheduleCallTaskAction: vi.fn(), reassignCallTaskAction: vi.fn(), scheduleCallbackAction: vi.fn(),
  callTaskEditOptions: vi.fn(), callbackContextAction: vi.fn(), callListContactFields: vi.fn(), callBackChoicesAction: vi.fn(),
}));
const voice = vi.hoisted(() => ({
  matchDialerContact: vi.fn(), endedCallRecord: vi.fn(), callContactContext: vi.fn(), callContactMatches: vi.fn(), linkCallContact: vi.fn(), findContactsToLink: vi.fn(),
}));
const createCustomer = vi.hoisted(() => vi.fn());
const refresh = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const dial = vi.hoisted(() => vi.fn().mockResolvedValue(true));
const telephone = vi.hoisted(() => ({ value: { activeCall: null as unknown, incoming: null as unknown, ended: null as unknown, dismissEnded: vi.fn(), status: 'offline', error: null, prepare: vi.fn(), ringHere: false, ringState: 'off', setRingHere: vi.fn() } }));
// The call form asks the server which numbers may place a call to the number it holds; here that
// answer never arrives, so the numbers each test draws the form with stand.
vi.mock('@/features/communications/voice/dialer-actions', () => ({ loadDialerAction: () => new Promise(() => undefined) }));
vi.mock('@/features/communications/voice/call-list-actions', () => actions);
vi.mock('@/features/communications/voice/actions', () => voice);
vi.mock('@/features/crm/customers/contact-actions', () => ({ createCustomerAction: createCustomer, companyOptionsAction: vi.fn().mockResolvedValue([]) }));
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), useRouter: () => ({ refresh }) }));
vi.mock('sonner', () => ({ toast }));
vi.mock('@/features/communications/voice/use-dial', () => ({ useDial: () => ({ dial, dialing: false, error: null }) }));
vi.mock('@/features/communications/voice/telephone-device', () => ({ useTelephoneDevice: () => telephone.value }));
vi.mock('@/features/communications/voice/add-to-call-list', () => ({ AddToCallList: () => null }));
vi.mock('@/features/communications/voice/active-call-dock', () => ({ ActiveCallDock: () => <div data-testid="live-call">Live call controls</div> }));
vi.mock('@/features/communications/voice/wrap-up-form', () => ({ WrapUpCallForm: ({ onSaved }: { onSaved?: () => void }) => <button type="button" onClick={() => onSaved?.()}>Save outcome</button> }));

const known = (id: string, name: string, phone: string): DialerQueueEntry => ({
  task: { id, customerId: id, customerName: name, title: `Call ${name}`, notes: null, dueAt: '2026-10-17T12:00:00Z', kind: 'call', status: 'open', opportunityId: null, opportunityTitle: null, ownerMembershipId: null, ownerName: null, completedAt: null, createdAt: '2026-10-16T12:00:00Z' },
  customer: { id, name, phone, email: null },
  standing: { mine: false, due: true, overdue: false, callback: false },
  origin: null,
});
/** A callback to a caller nobody has linked: the call's own number, no contact. */
const stranger: DialerQueueEntry = {
  task: { ...known('stranger', 'x', '+1').task, customerId: null, customerName: null, title: 'Wants a quote' },
  customer: null,
  standing: { mine: false, due: true, overdue: false, callback: true },
  origin: { callId: 'origin', startedAt: '2026-11-15T13:40:00Z', direction: 'inbound', status: 'no_answer', returnNumber: '+16475550188' },
};
const alice = known('alice', 'Alice', '+14165550101');
const office: OutboundLine = { id: 'office', e164: '+14165550100', label: 'Office', source: 'member_default', group: 'assigned', purpose: 'general', eligible: true, refusal: null, restrictionReason: null };
const anyNumber: CallingOptions = { numbers: [office], defaultNumber: office, unavailableReason: null, blocker: null, manualDialing: true };
const counts = (all: number): CallListCounts => ({ all, mine: 0, due: all, overdue: 0, upcoming: 0, callbacks: 0 });

type Props = Partial<ComponentProps<typeof DialerWorkspace>> & { queue: DialerQueueEntry[] };
function Dialer({ queue, ...props }: Props) {
  return <DialerWorkspace organizationId="tenant" timezone="America/Toronto" queueAvailable options={anyNumber} queue={queue} queueTotal={queue.length} queueCounts={counts(queue.length)} {...props} />;
}
const rows = (name: string) => screen.queryAllByRole('button', { name: new RegExp(name) }).filter(button => button.hasAttribute('aria-pressed'));
const workspace = () => screen.getByRole('region', { name: 'Calling console' });
const popout = (container: HTMLElement | null = null) => ({ container, error: null, open: vi.fn(), follow: vi.fn(), close: vi.fn(), updateDraft: vi.fn(), inlineHost: true, setInlineHost: vi.fn() });

beforeEach(() => {
  actions.callListEntryAction.mockResolvedValue({ error: 'unavailable', entry: null, recentCalls: [] });
  actions.loadCallListAction.mockResolvedValue({ error: 'unavailable', items: [], total: 0, counts: counts(0) });
  actions.nextCallListEntryAction.mockResolvedValue({ error: null, entry: null });
  voice.matchDialerContact.mockResolvedValue({ state: 'none' });
  voice.callContactContext.mockResolvedValue(null);
});
afterEach(() => {
  cleanup(); vi.clearAllMocks(); resetCallingSessions();
  dial.mockReset().mockResolvedValue(true);
  telephone.value = { ...telephone.value, activeCall: null, incoming: null, ended: null, status: 'offline' };
});

describe('a callback travels with its call', () => {
  it('is called from the main window as an attempt at the callback, and a typed number as nothing', async () => {
    render(<Dialer queue={[stranger, alice]} />);
    fireEvent.click(within(workspace()).getByRole('button', { name: 'Call' }));
    await waitFor(() => expect(dial).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+16475550188', callTaskId: 'stranger', customerId: undefined })));
    fireEvent.click(within(workspace()).getByRole('button', { name: 'Dial a number' }));
    fireEvent.change(screen.getByLabelText('Number to call'), { target: { value: '+14165550177' } });
    fireEvent.click(within(workspace()).getByRole('button', { name: 'Call' }));
    await waitFor(() => expect(dial).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+14165550177', callTaskId: null })));
  });

  it('opens the pop-out with the callback, follows another caller chosen while it is open, and lets go when nobody is', () => {
    const closed = popout();
    const app = render(<DialerPopoutContext.Provider value={closed}><Dialer queue={[stranger, alice]} /></DialerPopoutContext.Provider>);
    fireEvent.click(screen.getByRole('button', { name: 'Pop out dialer' }));
    expect(closed.open).toHaveBeenCalledWith(expect.objectContaining({ toNumber: '+16475550188', callTaskId: 'stranger', customerId: undefined }));
    // The window is open: choosing Alice here prepares the window for Alice, and only Alice.
    const opened = { ...popout(document.createElement('div')), follow: vi.fn() };
    app.rerender(<DialerPopoutContext.Provider value={opened}><Dialer queue={[stranger, alice]} /></DialerPopoutContext.Provider>);
    expect(opened.follow).not.toHaveBeenCalled();
    fireEvent.click(rows('Alice')[0]);
    expect(opened.follow).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+14165550101', callTaskId: 'alice', customerId: 'alice' }));
    fireEvent.click(rows('Alice')[0]);
    expect(opened.follow).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '', callTaskId: undefined, customerId: undefined }));
  });

  it('hands a typed number to the pop-out without the callback that was selected before', () => {
    const closed = popout();
    render(<DialerPopoutContext.Provider value={closed}><Dialer queue={[stranger]} /></DialerPopoutContext.Provider>);
    fireEvent.click(within(workspace()).getByRole('button', { name: 'Dial a number' }));
    fireEvent.change(screen.getByLabelText('Number to call'), { target: { value: '+16475550188' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pop out dialer' }));
    expect(closed.open).toHaveBeenCalledWith(expect.objectContaining({ toNumber: '+16475550188', callTaskId: undefined }));
  });

  it('opens on the entry a link names, over the session’s own choice', async () => {
    render(<Dialer queue={[alice]} entry={stranger} />);
    expect(rows('Unknown caller')).toHaveLength(0);
    fireEvent.click(within(workspace()).getByRole('button', { name: 'Call' }));
    await waitFor(() => expect(dial).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+16475550188', callTaskId: 'stranger' })));
  });

  it('in the pop-out, calls the callback’s number as an attempt and any other number as nothing', async () => {
    render(<NewCallForm organizationId="tenant" presentation="window" numbers={[office]} defaultNumber={office} toNumber="+16475550188" callTaskId="stranger" />);
    fireEvent.click(screen.getByRole('button', { name: 'Call' }));
    await waitFor(() => expect(dial).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+16475550188', callTaskId: 'stranger' })));
    fireEvent.change(screen.getByLabelText('Number to call'), { target: { value: '+16475550199' } });
    fireEvent.click(screen.getByRole('button', { name: 'Call' }));
    await waitFor(() => expect(dial).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+16475550199', callTaskId: null })));
  });
});

describe('Call back from call history', () => {
  /** The Dialer with one call history row offering Call back, as the route draws it. */
  const withHistory = (queue: DialerQueueEntry[], props: Partial<Props> = {}) =>
    render(<Dialer queue={queue} historyOpen history={<CallHistoryCallBack organizationId="tenant" callId="history-call" />} {...props} />);
  const callBack = () => screen.getByRole('button', { name: 'Call back' });

  it('prepares the call’s own callback as that entry, dials nothing, and records the call as an attempt at it', async () => {
    actions.callBackChoicesAction.mockResolvedValue({ error: null, number: '+16475550188', own: stranger, others: [] });
    withHistory([alice]);
    fireEvent.click(callBack());
    await waitFor(() => expect(workspace()).toHaveAttribute('data-state', 'contact'));
    expect(actions.callBackChoicesAction).toHaveBeenCalledWith('tenant', 'history-call');
    expect(dial).not.toHaveBeenCalled();
    expect(callBack()).toBeInTheDocument();
    fireEvent.click(within(workspace()).getByRole('button', { name: 'Call' }));
    await waitFor(() => expect(dial).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+16475550188', callTaskId: 'stranger' })));
  });

  it('prepares the number alone when nothing on the list is rung on it, shown and not edited for a member who cannot dial any number', async () => {
    actions.callBackChoicesAction.mockResolvedValue({ error: null, number: '+16475550123', own: null, others: [] });
    withHistory([alice], { options: { ...anyNumber, manualDialing: false } });
    fireEvent.click(callBack());
    await waitFor(() => expect(workspace()).toHaveTextContent('(647)555-0123'));
    expect(within(workspace()).queryByLabelText('Number to call')).toBeNull();
    expect(dial).not.toHaveBeenCalled();
    fireEvent.click(within(workspace()).getByRole('button', { name: 'Call' }));
    await waitFor(() => expect(dial).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+16475550123' })));
    expect(dial.mock.lastCall?.[0].callTaskId ?? null).toBeNull();
  });

  it('asks which entry when the number has several, and attributes nothing until one is chosen', async () => {
    const first = { ...known('first', 'Pat', '+16475550144'), standing: { mine: false, due: true, overdue: false, callback: false } };
    const second = { ...stranger, task: { ...stranger.task, id: 'second', title: 'Second callback' }, origin: { ...stranger.origin!, returnNumber: '+16475550144' } };
    actions.callBackChoicesAction.mockResolvedValue({ error: null, number: '+16475550144', own: null, others: [first, second] });
    withHistory([alice]);
    const before = workspace().getAttribute('data-state');
    fireEvent.click(callBack());
    const dialog = await screen.findByRole('dialog', { name: 'Call back (647)555-0144' });
    expect(within(dialog).getByText('This number is on the call list more than once.')).toBeVisible();
    expect(within(within(dialog).getByRole('list', { name: 'Call list entries for this number' })).getAllByRole('listitem')).toHaveLength(2);
    // Behind the open dialog the console is hidden from assistive technology, and unchanged.
    expect(screen.getByRole('region', { name: 'Calling console', hidden: true }).getAttribute('data-state')).toBe(before);
    fireEvent.click(within(within(dialog).getAllByRole('listitem')[1]).getByRole('button', { name: 'Prepare' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(within(workspace()).getByRole('button', { name: 'Call' }));
    await waitFor(() => expect(dial).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+16475550144', callTaskId: 'second' })));
    // Or the number with no entry at all.
    fireEvent.click(callBack());
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Call without an entry' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(within(workspace()).getByRole('button', { name: 'Call' }));
    await waitFor(() => expect(dial).toHaveBeenLastCalledWith(expect.objectContaining({ toNumber: '+16475550144' })));
    expect(dial.mock.lastCall?.[0].callTaskId ?? null).toBeNull();
  });

  it('does nothing while a call is live, and says why it cannot when there is no number', async () => {
    telephone.value = { ...telephone.value, activeCall: { callId: 'live', customerId: null, contactLabel: '(416)555-0101', direction: 'outgoing', state: 'in_call', startedAt: Date.now() } };
    const app = withHistory([alice]);
    expect(callBack()).toBeDisabled();
    app.unmount();
    telephone.value = { ...telephone.value, activeCall: null };
    actions.callBackChoicesAction.mockResolvedValue({ error: 'There is no number to call back.', number: null, own: null, others: [] });
    withHistory([alice]);
    fireEvent.click(callBack());
    expect(await screen.findByRole('alert')).toHaveTextContent('There is no number to call back.');
  });

  it('draws nothing outside the Dialer', () => {
    const { container } = render(<CallHistoryCallBack organizationId="tenant" callId="history-call" />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Auto-advance', () => {
  it('says how many calls are left to choose by hand, and completes nothing', async () => {
    const endedCall = { callId: 'call', contactLabel: 'Alice', customerId: 'alice', direction: 'outgoing', ringSeconds: 4, durationSeconds: 60 };
    voice.endedCallRecord.mockResolvedValue({ id: 'call', status: 'completed', note: '', outcome: null, ringSeconds: 4, talkSeconds: 60 });
    telephone.value = { ...telephone.value, ended: endedCall };
    const user = userEvent.setup();
    const app = render(<Dialer queue={[alice, stranger]} outcomes={[]} options={{ ...anyNumber, manualDialing: false }} />);
    await chooseOption(screen.getByLabelText('Calling mode'), 'auto');
    actions.nextCallListEntryAction.mockResolvedValue({ error: null, entry: null, byHand: 2 });
    await user.click(within(workspace()).getByRole('button', { name: 'Next call' }));
    telephone.value = { ...telephone.value, ended: null };
    app.rerender(<Dialer queue={[alice, stranger]} outcomes={[]} options={{ ...anyNumber, manualDialing: false }} />);
    await waitFor(() => expect(workspace()).toHaveAttribute('data-state', 'complete'));
    expect(within(workspace()).getByRole('heading', { name: 'No more calls to prepare' })).toBeVisible();
    expect(workspace()).toHaveTextContent('2 to choose from the list: they are not prepared automatically.');
    expect(dial).not.toHaveBeenCalled();
    expect(actions.completeCallTaskAction).not.toHaveBeenCalled();
    expect(rows('Unknown caller')).toHaveLength(1);
  });
});

describe('Create and link', () => {
  beforeEach(() => {
    actions.callListContactFields.mockResolvedValue({ error: null, definitions: [] });
  });

  it('offers the contacts already on the number first, and links one without creating anything', async () => {
    const user = userEvent.setup();
    voice.callContactMatches.mockResolvedValue({ error: null, contacts: [{ id: 'ann', name: 'Ann Lee', phone: '+16475550188', email: null }, { id: 'al', name: 'Al Lee', phone: '+16475550188', email: null }] });
    voice.linkCallContact.mockResolvedValue({ error: null });
    const onLinked = vi.fn();
    render(<CreateCallContact organizationId="tenant" callId="origin" number="+16475550188" onLinked={onLinked} />);
    await user.click(screen.getByRole('button', { name: 'Create and link' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create and link contact' });
    expect(within(dialog).getByText('Several contacts already use this number.')).toBeVisible();
    const list = within(dialog).getByRole('list', { name: 'Contacts with this number' });
    await user.click(within(within(list).getAllByRole('listitem')[0]).getByRole('button', { name: 'Link' }));
    await waitFor(() => expect(voice.linkCallContact).toHaveBeenCalledWith('tenant', 'origin', 'ann'));
    expect(createCustomer).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Call linked to Ann Lee.');
    expect(onLinked).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it('creates a new contact on request with CRM’s form, started with the call’s number, saved as Create and link', async () => {
    const user = userEvent.setup();
    voice.callContactMatches.mockResolvedValue({ error: null, contacts: [{ id: 'ann', name: 'Ann Lee', phone: '+16475550188', email: null }] });
    createCustomer.mockResolvedValue({ error: null, created: true, id: 'new', contactType: 'person', name: 'Rita Roof' });
    render(<CreateCallContact organizationId="tenant" callId="origin" number="+16475550188" />);
    await user.click(screen.getByRole('button', { name: 'Create and link' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create and link contact' });
    expect(within(dialog).getByText('A contact already uses this number.')).toBeVisible();
    await user.click(within(dialog).getByRole('button', { name: 'Create a new contact' }));
    const form = await screen.findByRole('dialog', { name: 'Create and link contact' });
    // Person or company is chosen, never guessed.
    expect(within(form).queryByLabelText('Name')).toBeNull();
    await user.click(within(form).getByRole('radio', { name: /Person/ }));
    expect(within(form).getByLabelText(/^Phone/)).toHaveValue('(647)555-0188');
    await user.type(within(form).getByLabelText('Name'), 'Rita Roof');
    await user.click(within(form).getByRole('button', { name: 'Create and link' }));
    await waitFor(() => expect(createCustomer).toHaveBeenCalled());
    const sent = createCustomer.mock.calls[0][1] as FormData;
    expect(sent.get('linkCallId')).toBe('origin');
    expect(sent.get('contactType')).toBe('person');
    expect(sent.get('name')).toBe('Rita Roof');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Created Rita Roof and linked this call.'));
  });

  it('goes straight to the form when nobody holds the number, and keeps a refusal on screen', async () => {
    const user = userEvent.setup();
    voice.callContactMatches.mockResolvedValue({ error: null, contacts: [] });
    render(<CreateCallContact organizationId="tenant" callId="origin" number={null} />);
    await user.click(screen.getByRole('button', { name: 'Create and link' }));
    const form = await screen.findByRole('dialog', { name: 'Create and link contact' });
    expect(within(form).queryByRole('list', { name: 'Contacts with this number' })).toBeNull();
    // Someone linked the call a moment ago: the database created nothing, and the form says so with its input kept.
    createCustomer.mockResolvedValue({ error: 'This call is already linked to a contact.', created: false });
    await user.click(within(form).getByRole('radio', { name: /Company/ }));
    await user.type(within(form).getByLabelText('Company name'), 'Roofs Inc');
    await user.click(within(form).getByRole('button', { name: 'Create and link' }));
    expect(await within(form).findByText('This call is already linked to a contact.')).toBeVisible();
    expect(within(form).getByLabelText('Company name')).toHaveValue('Roofs Inc');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('says why when the options cannot be opened', async () => {
    const user = userEvent.setup();
    actions.callListContactFields.mockResolvedValue({ error: 'Your role cannot add contacts.', definitions: [] });
    voice.callContactMatches.mockResolvedValue({ error: null, contacts: [] });
    render(<CreateCallContact organizationId="tenant" callId="origin" number={null} />);
    await user.click(screen.getByRole('button', { name: 'Create and link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Your role cannot add contacts.');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
