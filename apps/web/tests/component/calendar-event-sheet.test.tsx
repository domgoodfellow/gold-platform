// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PagePanel, WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';
import { EventSheet, type EventSheetContext } from '@/features/calendar/event-sheet';
import { syncFromLink, type CalendarOutcome } from '@/features/calendar/action-feedback';
import type { CalendarEvent, CalendarEventLink } from '@/lib/domain/calendar/events';

const actions = vi.hoisted(() => ({ saveEventAction: vi.fn(), resolveEventConflictAction: vi.fn(), retryEventSendAction: vi.fn() }));
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('@/features/calendar/actions', () => actions);
vi.mock('next/navigation', async (original) => ({ ...(await original<typeof import('next/navigation')>()), useRouter: () => router }));
vi.mock('sonner', () => ({ toast }));

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const context: EventSheetContext = {
  organizationId: 'org', timezone: 'America/Toronto', assignees: [{ id: 'm1', displayName: 'Ada' }], viewerMembershipId: 'm1', mayAssign: true,
  publishTargets: [{ resourceId: 'cal', name: 'Bookings', workspace: 'crm' }], calendarNames: { cal: 'Bookings' },
};
const link = (state: CalendarEventLink['state'], extra: Partial<CalendarEventLink> = {}): CalendarEventLink =>
  ({ resourceId: 'cal', state, lastError: null, conflict: null, ...extra });
const event = (eventLink: CalendarEventLink | null = null): CalendarEvent => ({
  id: 'e1', organizationId: 'org', workspace: 'crm', title: 'Site visit', startsAt: '2027-01-05T14:00:00Z', endsAt: '2027-01-05T15:00:00Z',
  allDay: false, notes: null, status: 'scheduled', createdBy: 'u1', assigneeMembershipId: null, origin: 'gildops', actingPrincipal: 'person', link: eventLink,
});
/** The drawer docks in the page's panel, as it does under the workspace shell. */
const page = (children: ReactNode) => render(<WorkspaceRailProvider>{children}<PagePanel /></WorkspaceRailProvider>);
const done = (outcome: CalendarOutcome) => ({ error: null, savedId: 'e1', outcome });

async function openNew() {
  const user = userEvent.setup();
  page(<EventSheet context={context} workspace="crm" startsAt="2027-01-05T14:00:00Z"/>);
  await user.click(screen.getByRole('button', { name: 'New event' }));
  await user.type(await screen.findByLabelText('Title'), 'Site visit');
  return user;
}
async function openExisting(eventLink: CalendarEventLink | null) {
  const user = userEvent.setup();
  page(<EventSheet context={context} event={event(eventLink)} startsAt="2027-01-05T14:00:00Z">Site visit</EventSheet>);
  await user.click(screen.getByRole('button', { name: 'Site visit' }));
  await screen.findByRole('heading', { name: 'Edit event' });
  return user;
}

describe('Saving an event', () => {
  it('says the event was created only after the save succeeded, then closes', async () => {
    actions.saveEventAction.mockResolvedValue(done({ action: 'created', sync: 'none', reason: null }));
    const user = await openNew();
    await user.click(screen.getByRole('button', { name: 'Save event' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Event created'));
    expect(router.refresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'New event' })).toBeNull());
  });

  it('says an existing event was updated, and that Google is up to date only when the send was recorded', async () => {
    actions.saveEventAction.mockResolvedValue(done({ action: 'updated', sync: 'sent', reason: null }));
    const user = await openExisting(link('in_sync'));
    await user.click(screen.getByRole('button', { name: 'Save event' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Event updated. Google Calendar is up to date.'));
  });

  it('separates a saved event from one still waiting for Google', async () => {
    actions.saveEventAction.mockResolvedValue(done({ action: 'created', sync: 'queued', reason: null }));
    const user = await openNew();
    await user.click(screen.getByRole('button', { name: 'Save event' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Event created. It will be sent to Google Calendar shortly.'));
    expect(toast.success).not.toHaveBeenCalledWith(expect.stringContaining('up to date'));
  });

  it('keeps the local save but says plainly when Google was not updated', async () => {
    actions.saveEventAction.mockResolvedValue(done({ action: 'created', sync: 'failed', reason: 'Google refused this account.' }));
    const user = await openNew();
    await user.click(screen.getByRole('button', { name: 'Save event' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Event created, but Google Calendar was not updated: Google refused this account.'));
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('sends Cancel event as a cancellation and confirms it', async () => {
    actions.saveEventAction.mockResolvedValue(done({ action: 'cancelled', sync: 'sent', reason: null }));
    const user = await openExisting(link('in_sync'));
    await user.click(screen.getByRole('button', { name: 'Cancel event' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Event cancelled. Google Calendar is up to date.'));
    expect((actions.saveEventAction.mock.calls[0][1] as FormData).get('intent')).toBe('cancel');
  });

  it('keeps the panel, what was typed and the reason when the save is refused, with no toast', async () => {
    actions.saveEventAction.mockResolvedValue({ error: 'End must be after start.', savedId: null });
    const user = await openNew();
    await user.click(screen.getByRole('button', { name: 'Save event' }));
    expect(await screen.findByText('End must be after start.')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'New event' })).toBeTruthy();
    expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Site visit');
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe('Send again', () => {
  const failed = () => link('error', { lastError: 'Google could not be reached.' });

  it('confirms the send only when Google recorded it', async () => {
    actions.retryEventSendAction.mockResolvedValue(done({ action: 'sent_again', sync: 'sent', reason: null }));
    const user = await openExisting(failed());
    await user.click(screen.getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Sent to Google Calendar'));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit event' })).toBeNull());
  });

  it('says queued, not sent, while Google has not answered', async () => {
    actions.retryEventSendAction.mockResolvedValue(done({ action: 'sent_again', sync: 'queued', reason: null }));
    const user = await openExisting(failed());
    await user.click(screen.getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Queued to send to Google Calendar'));
  });

  it('keeps the panel open with its error and Send again when Google still refuses', async () => {
    actions.retryEventSendAction.mockResolvedValue(done({ action: 'sent_again', sync: 'failed', reason: 'Access to this calendar was removed.' }));
    const user = await openExisting(failed());
    await user.click(screen.getByRole('button', { name: 'Send again' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Not sent: Access to this calendar was removed.'));
    expect(router.refresh).toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Edit event' })).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toBe('Google could not be reached.');
    expect(screen.getByRole('button', { name: 'Send again' })).toBeTruthy();
  });

  it('shows a refusal in place, with no toast', async () => {
    actions.retryEventSendAction.mockResolvedValue({ error: 'This event could not be sent again. Check your access and try again.', savedId: null });
    const user = await openExisting(failed());
    await user.click(screen.getByRole('button', { name: 'Send again' }));
    expect(await screen.findByText('This event could not be sent again. Check your access and try again.')).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('Resolving a conflict', () => {
  const conflict = () => link('conflict', { conflict: { title: 'Site visit (moved)', startsAt: '2027-01-05T16:00:00Z', endsAt: '2027-01-05T17:00:00Z', startDate: null, endDate: null, allDay: false, deleted: false } });

  it('confirms keeping this version, and that Google now has it', async () => {
    actions.resolveEventConflictAction.mockResolvedValue(done({ action: 'kept_gildops', sync: 'sent', reason: null }));
    const user = await openExisting(conflict());
    await user.click(screen.getByRole('button', { name: 'Keep this version' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Kept this version. Google Calendar is up to date.'));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit event' })).toBeNull());
  });

  it('confirms keeping Google’s version', async () => {
    actions.resolveEventConflictAction.mockResolvedValue(done({ action: 'kept_google', sync: 'sent', reason: null }));
    const user = await openExisting(conflict());
    await user.click(screen.getByRole('button', { name: 'Keep Google’s version' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Kept Google’s version'));
  });

  it('keeps the panel open when this version could not be sent', async () => {
    actions.resolveEventConflictAction.mockResolvedValue(done({ action: 'kept_gildops', sync: 'retrying', reason: 'Google could not be reached.' }));
    const user = await openExisting(conflict());
    await user.click(screen.getByRole('button', { name: 'Keep this version' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Kept this version, but not in Google Calendar yet: Google could not be reached. GildOps will try again.'));
    expect(screen.getByRole('heading', { name: 'Edit event' })).toBeTruthy();
  });
});

describe('The Google status block', () => {
  it('is set apart from the form by the shared separator', async () => {
    await openExisting(link('in_sync'));
    expect(screen.getByRole('region', { name: 'Google Calendar' }).textContent).toContain('Bookings · Up to date');
    expect(document.querySelector('[data-slot="separator"]')).not.toBeNull();
  });

  it('has no separator for an event that is not linked', async () => {
    await openExisting(null);
    expect(document.querySelector('[data-slot="separator"]')).toBeNull();
  });
});

describe('Reading where Google stands', () => {
  it('claims nothing when the link could not be read, and tells a retry apart from a queued send', () => {
    expect(syncFromLink(undefined)).toEqual({ sync: 'unknown', reason: null });
    expect(syncFromLink(null)).toEqual({ sync: 'none', reason: null });
    expect(syncFromLink(link('pending_push'))).toEqual({ sync: 'queued', reason: null });
    expect(syncFromLink(link('pending_push', { lastError: 'Timed out.' }))).toEqual({ sync: 'retrying', reason: 'Timed out.' });
    expect(syncFromLink(link('in_sync'))).toEqual({ sync: 'sent', reason: null });
    expect(syncFromLink(link('error', { lastError: 'Refused.' }))).toEqual({ sync: 'failed', reason: 'Refused.' });
  });
});
