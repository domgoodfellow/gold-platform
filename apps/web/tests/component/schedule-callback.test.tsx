// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScheduleCallback } from '@/features/communications/voice/schedule-callback';
import { CallFollowUpActions } from '@/features/communications/voice/call-follow-up';
import type { CallbackContext } from '@/lib/domain/tasks/call-list';

/**
 * Schedule callback as one dialog wherever it opens, for a caller nobody has linked to a contact:
 * who and when the call was, the business's own clock and zone, a required reason, an open callback
 * edited rather than scheduled twice, a closed one scheduled again only in so many words, a caller
 * with no number kept as a follow-up without one; and the call record's follow-up actions. The
 * server actions are stand-ins; `callbacks-without-contact.test.ts` holds the database to the same rules.
 */

const actions = vi.hoisted(() => ({
  callbackContextAction: vi.fn(), scheduleCallbackAction: vi.fn(), rescheduleCallTaskAction: vi.fn(), reassignCallTaskAction: vi.fn(),
  completeCallTaskAction: vi.fn(), removeFromCallListAction: vi.fn(),
}));
const voice = vi.hoisted(() => ({ dismissCallFollowUpAction: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/features/communications/voice/call-list-actions', () => actions);
vi.mock('@/features/communications/voice/actions', () => voice);
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), useRouter: () => ({ refresh }) }));
vi.mock('sonner', () => ({ toast }));

const ZONE = 'America/Toronto';
const options = { timezone: ZONE, dueAt: '2026-11-15T09:00', members: [{ id: 'm1', name: 'Priya Shah' }, { id: 'm2', name: 'Sam Lee' }] };
const context = (overrides: Partial<CallbackContext> = {}): CallbackContext => ({
  callId: 'call', direction: 'inbound', status: 'no_answer', startedAt: '2026-11-15T13:40:00Z',
  externalNumber: '+16475550188', returnNumber: '+16475550188', contact: null, callback: null, entry: null, attempts: 0, dismissedAt: null,
  ...overrides,
});
const openCallback: NonNullable<CallbackContext['callback']> = { id: 'cb', title: 'Wants a quote', notes: null, dueAt: '2026-11-16T15:00:00Z', status: 'open', ownerMembershipId: 'm1', ownerName: 'Priya Shah', cancelReason: null, completedAt: null };

async function openDialog(given: CallbackContext) {
  actions.callbackContextAction.mockResolvedValue({ error: null, context: given, options });
  const scheduled = vi.fn();
  render(<ScheduleCallback organizationId="tenant" callId="call" onScheduled={scheduled} />);
  await userEvent.click(screen.getByRole('button', { name: 'Schedule callback' }));
  const dialog = await screen.findByRole('dialog');
  await within(dialog).findByLabelText('Date');
  return { dialog, scheduled };
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => cleanup());

describe('scheduling a callback for a caller with no contact', () => {
  it('names the caller and the call, starts an hour out on the business’s clock, and needs a reason', async () => {
    const user = userEvent.setup();
    actions.scheduleCallbackAction.mockResolvedValue({ error: null, result: 'scheduled', dueAt: '2026-11-15T15:00:00.000Z' });
    const { dialog, scheduled } = await openDialog(context());
    expect(within(dialog).getByText('Unknown caller')).toBeVisible();
    expect(within(dialog).getByText(/\(647\) ?555-0188 · Called 15 Nov, 08:40/)).toBeVisible();
    expect(within(dialog).getByText(ZONE)).toBeVisible();
    expect(within(dialog).getByLabelText('Date')).toHaveValue('2026-11-15');
    expect(within(dialog).getByLabelText('Time')).toHaveValue('10:00');
    expect(within(dialog).getByRole('button', { name: 'In 1 hour' })).toHaveAttribute('aria-pressed', 'true');
    // Nothing to type a number into: the call's own number is the one rung.
    expect(within(dialog).queryByRole('textbox', { name: /number/i })).not.toBeInTheDocument();
    const submit = within(dialog).getByRole('button', { name: 'Schedule callback' });
    expect(submit).toBeDisabled();

    await user.click(within(dialog).getByRole('button', { name: 'Tomorrow' }));
    expect(within(dialog).getByLabelText('Date')).toHaveValue('2026-11-16');
    expect(within(dialog).getByLabelText('Time')).toHaveValue('09:00');
    fireEvent.change(within(dialog).getByLabelText('Time'), { target: { value: '11:30' } });
    expect(within(dialog).getByRole('button', { name: 'Custom' })).toHaveAttribute('aria-pressed', 'true');
    await user.type(within(dialog).getByLabelText(/Reason for callback/), 'Wants a quote');
    await user.type(within(dialog).getByLabelText(/Notes/), 'Mentioned the back deck');
    await user.click(submit);
    await waitFor(() => expect(actions.scheduleCallbackAction).toHaveBeenCalledWith('tenant', 'call', {
      dueAt: '2026-11-16T11:30', reason: 'Wants a quote', ownerMembershipId: undefined, notes: 'Mentioned the back deck', moveTaskId: undefined, afterClosed: false,
    }));
    expect(toast.success).toHaveBeenCalledWith('Callback scheduled for 15 Nov, 10:00.');
    expect(scheduled).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('keeps a withheld caller as a follow-up without a number, and says so', async () => {
    const { dialog } = await openDialog(context({ externalNumber: null, returnNumber: null }));
    expect(within(dialog).getByText(/Withheld number · Called/)).toBeVisible();
    expect(within(dialog).getByText('No number to call back.')).toBeVisible();
  });

  it('shows a refusal in the dialog with what was typed kept', async () => {
    const user = userEvent.setup();
    actions.scheduleCallbackAction.mockResolvedValue({ error: 'That time does not exist in America/Toronto. Choose another.' });
    const { dialog, scheduled } = await openDialog(context());
    await user.type(within(dialog).getByLabelText(/Reason for callback/), 'Spring visit');
    await user.click(within(dialog).getByRole('button', { name: 'Schedule callback' }));
    expect(await within(dialog).findByText('That time does not exist in America/Toronto. Choose another.')).toBeVisible();
    expect(within(dialog).getByLabelText(/Reason for callback/)).toHaveValue('Spring visit');
    expect(scheduled).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('edits the call’s open callback instead of scheduling a second one', async () => {
    const user = userEvent.setup();
    actions.rescheduleCallTaskAction.mockResolvedValue({ error: null });
    actions.reassignCallTaskAction.mockResolvedValue({ error: null });
    const { dialog } = await openDialog(context({ callback: openCallback }));
    expect(within(dialog).getByRole('heading', { name: 'Callback' })).toBeVisible();
    expect(within(dialog).getByText('Wants a quote')).toBeVisible();
    expect(within(dialog).queryByLabelText(/Reason for callback/)).not.toBeInTheDocument();
    // Its own time, in the business's zone.
    expect(within(dialog).getByLabelText('Date')).toHaveValue('2026-11-16');
    expect(within(dialog).getByLabelText('Time')).toHaveValue('10:00');
    const save = within(dialog).getByRole('button', { name: 'Save changes' });
    expect(save).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Time'), { target: { value: '14:00' } });
    await user.click(save);
    await waitFor(() => expect(actions.rescheduleCallTaskAction).toHaveBeenCalledWith('tenant', 'cb', '2026-11-16T14:00'));
    expect(actions.reassignCallTaskAction).not.toHaveBeenCalled();
    expect(actions.scheduleCallbackAction).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledWith('Callback for Unknown caller saved.');
  });

  it('says a closed callback is closed, and schedules another only as another', async () => {
    const user = userEvent.setup();
    actions.scheduleCallbackAction.mockResolvedValue({ error: null, result: 'scheduled', dueAt: '2026-11-15T15:00:00.000Z' });
    const { dialog } = await openDialog(context({ callback: { ...openCallback, status: 'cancelled', cancelReason: 'Booked online' } }));
    expect(within(dialog).getByText('This call’s callback was cancelled: Booked online')).toBeVisible();
    await user.type(within(dialog).getByLabelText(/Reason for callback/), 'Asked again');
    await user.click(within(dialog).getByRole('button', { name: 'Schedule callback' }));
    await waitFor(() => expect(actions.scheduleCallbackAction).toHaveBeenCalledWith('tenant', 'call', expect.objectContaining({ afterClosed: true, reason: 'Asked again' })));
  });
});

describe('a call record’s follow-up actions', () => {
  it('cancels a callback only with a reason, and completes it in one step', async () => {
    const user = userEvent.setup();
    actions.removeFromCallListAction.mockResolvedValue({ error: null });
    actions.completeCallTaskAction.mockResolvedValue({ error: null });
    render(<CallFollowUpActions organizationId="tenant" callId="call" callbackId="cb" mayManage mayCancel mayDismiss={false} />);
    expect(screen.getByRole('button', { name: 'Change callback' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'No further action' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel callback' }));
    const confirm = await screen.findByRole('alertdialog', { name: 'Cancel this callback?' });
    const submit = within(confirm).getByRole('button', { name: 'Cancel callback' });
    expect(submit).toBeDisabled();
    await user.type(within(confirm).getByLabelText('Reason'), 'Booked online');
    await user.click(submit);
    await waitFor(() => expect(actions.removeFromCallListAction).toHaveBeenCalledWith('tenant', 'cb', 'Booked online'));
    expect(toast.success).toHaveBeenCalledWith('Callback cancelled.');
    expect(refresh).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Complete callback' }));
    await waitFor(() => expect(actions.completeCallTaskAction).toHaveBeenCalledWith('tenant', 'cb'));
  });

  it('keeps the cancel dialog open with the refusal', async () => {
    const user = userEvent.setup();
    actions.removeFromCallListAction.mockResolvedValue({ error: 'Your role cannot remove people from the call list.' });
    render(<CallFollowUpActions organizationId="tenant" callId="call" callbackId="cb" mayManage={false} mayCancel mayDismiss={false} />);
    expect(screen.queryByRole('button', { name: 'Complete callback' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel callback' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.type(within(confirm).getByLabelText('Reason'), 'Duplicate');
    await user.click(within(confirm).getByRole('button', { name: 'Cancel callback' }));
    expect(await within(confirm).findByText('Your role cannot remove people from the call list.')).toBeVisible();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('offers No further action for a missed call without a callback, and only what the member may do', async () => {
    const user = userEvent.setup();
    voice.dismissCallFollowUpAction.mockResolvedValue({ error: null });
    const app = render(<CallFollowUpActions organizationId="tenant" callId="call" callbackId={null} mayManage mayCancel mayDismiss />);
    expect(screen.getByRole('button', { name: 'Schedule callback' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Cancel callback' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'No further action' }));
    await waitFor(() => expect(voice.dismissCallFollowUpAction).toHaveBeenCalledWith('tenant', 'call'));
    expect(toast.success).toHaveBeenCalledWith('Marked as needing no further action.');
    app.unmount();
    render(<CallFollowUpActions organizationId="tenant" callId="call" callbackId={null} mayManage={false} mayCancel={false} mayDismiss={false} />);
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});
