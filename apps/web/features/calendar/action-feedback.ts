import type { CalendarEventLink } from '@/lib/domain/calendar/events';

/**
 * What a calendar action did, kept in two parts: the change GildOps recorded, and where the
 * event's Google copy stands afterwards. The second is read back from the database after the send
 * attempt, so "up to date" is said only when the provider's answer was recorded as in step.
 */
export type CalendarSync = 'none' | 'sent' | 'queued' | 'retrying' | 'failed' | 'conflict' | 'deleted' | 'unknown';
export type CalendarOutcome = {
  action: 'created' | 'updated' | 'cancelled' | 'kept_gildops' | 'kept_google' | 'sent_again';
  sync: CalendarSync;
  /** The provider's or GildOps' reason, when the change did not reach Google. */
  reason: string | null;
};

/** `undefined`: the link could not be read, so nothing is claimed about Google. */
export function syncFromLink(link: CalendarEventLink | null | undefined): Pick<CalendarOutcome, 'sync' | 'reason'> {
  if (link === undefined) return { sync: 'unknown', reason: null };
  if (link === null || link.state === 'detached') return { sync: 'none', reason: null };
  switch (link.state) {
    case 'in_sync': return { sync: 'sent', reason: null };
    case 'pending_push': return link.lastError ? { sync: 'retrying', reason: link.lastError } : { sync: 'queued', reason: null };
    case 'error': return { sync: 'failed', reason: link.lastError };
    case 'conflict': return { sync: 'conflict', reason: null };
    case 'external_deleted': return { sync: 'deleted', reason: null };
  }
}

const DONE: Record<Exclude<CalendarOutcome['action'], 'sent_again'>, string> = {
  created: 'Event created', updated: 'Event updated', cancelled: 'Event cancelled',
  kept_gildops: 'Kept this version', kept_google: 'Kept Google’s version',
};

/**
 * The toast for an outcome, and whether the panel stays open. A Google problem after a person
 * resolved a conflict or sent again keeps the panel open, where its state and Send again are.
 */
export function calendarFeedback(outcome: CalendarOutcome): { tone: 'success' | 'error'; message: string; keepOpen: boolean } {
  const why = outcome.reason ? `: ${outcome.reason}` : '.';
  if (outcome.action === 'sent_again') {
    switch (outcome.sync) {
      case 'sent': return { tone: 'success', message: 'Sent to Google Calendar', keepOpen: false };
      case 'queued': return { tone: 'success', message: 'Queued to send to Google Calendar', keepOpen: false };
      case 'retrying': return { tone: 'error', message: `Not sent yet${why} GildOps will try again.`, keepOpen: true };
      case 'conflict': return { tone: 'error', message: 'Changed in Google too. Choose which version to keep.', keepOpen: true };
      case 'deleted': return { tone: 'error', message: 'Deleted in Google, so it was not sent.', keepOpen: true };
      case 'none': return { tone: 'error', message: 'This event is no longer synchronized with Google Calendar.', keepOpen: true };
      case 'unknown': return { tone: 'error', message: 'Queued, but whether Google Calendar was updated could not be checked.', keepOpen: true };
      case 'failed': return { tone: 'error', message: `Not sent${why}`, keepOpen: true };
    }
  }
  const done = DONE[outcome.action];
  // Resolving a conflict is done from the Google status block; a problem after it is shown there.
  const fromStatus = outcome.action === 'kept_gildops' || outcome.action === 'kept_google';
  switch (outcome.sync) {
    case 'none': case 'sent': return { tone: 'success', message: outcome.sync === 'sent' && outcome.action !== 'kept_google' ? `${done}. Google Calendar is up to date.` : done, keepOpen: false };
    case 'queued': return { tone: 'success', message: `${done}. It will be sent to Google Calendar shortly.`, keepOpen: false };
    case 'retrying': return { tone: 'error', message: `${done}, but not in Google Calendar yet${why} GildOps will try again.`, keepOpen: fromStatus };
    case 'failed': return { tone: 'error', message: `${done}, but Google Calendar was not updated${why}`, keepOpen: fromStatus };
    case 'conflict': return { tone: 'error', message: `${done}, but it was also changed in Google. Open it to choose which version to keep.`, keepOpen: fromStatus };
    case 'deleted': return { tone: 'error', message: `${done}, but it was deleted in Google.`, keepOpen: fromStatus };
    case 'unknown': return { tone: 'error', message: `${done}. Whether Google Calendar was updated could not be checked.`, keepOpen: fromStatus };
  }
}
