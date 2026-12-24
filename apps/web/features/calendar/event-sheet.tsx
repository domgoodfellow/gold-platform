'use client';
import { useActionState, useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { TextArea, TextInput } from '@/components/controls/inputs';
import { FormError, FormField } from '@/components/controls/form';
import { useDrawerFormSubmit } from '@/components/controls/use-drawer-form-submit';
import { CheckboxField } from '@/components/controls/checkbox-field';
import { Separator } from '@/components/ui/separator';
import { PageDrawer, PageDrawerContent, PageDrawerHeader, PageDrawerTitle, PageDrawerTrigger } from '@/components/panels/page-drawer';
import { saveEventAction, resolveEventConflictAction, retryEventSendAction, type CalendarActionState } from '@/features/calendar/actions';
import { calendarFeedback } from '@/features/calendar/action-feedback';
import type { CalendarEvent, CalendarLinkState } from '@/lib/domain/calendar/events';
import { WORKSPACES, type WorkspaceKey } from '@/lib/navigation/workspaces';
import { SelectField } from '@/components/controls/select-field';

export type EventSheetContext = {
  organizationId: string;
  timezone: string;
  /** Active members an event may be assigned to. */
  assignees: { id: string; displayName: string }[];
  viewerMembershipId: string | null;
  mayAssign: boolean;
  /** Connected calendars a new event may also be kept in (Publish only or Two-way). */
  publishTargets: { resourceId: string; name: string; workspace: WorkspaceKey | null }[];
  calendarNames: Record<string, string>;
};

const LINK_STATES: Record<CalendarLinkState, string> = {
  pending_push: 'Waiting to send', in_sync: 'Up to date', conflict: 'Changed in both places', error: 'Not sent',
  external_deleted: 'Deleted in Google', detached: 'No longer synchronized',
};

function localInput(instant: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant));
  const part = (type: string) => parts.find(p => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}`;
}
function when(startsAt: string | null, endsAt: string | null, timezone: string) {
  if (!startsAt) return '';
  const format = new Intl.DateTimeFormat(undefined, { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' });
  return endsAt ? format.formatRange(new Date(startsAt), new Date(endsAt)) : format.format(new Date(startsAt));
}

export function EventSheet({ context, workspace, event, startsAt, mayEdit = true, children, slot = false }: {
  context: EventSheetContext; workspace?: WorkspaceKey; event?: CalendarEvent;
  startsAt: string; mayEdit?: boolean; children?: ReactNode; slot?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return <PageDrawer widthKey="calendar.event" open={open} onOpenChange={setOpen}>
    <PageDrawerTrigger asChild><Button tone={event || slot ? 'text' : 'primary'} className={slot ? 'h-full w-full rounded-none p-0 hover:bg-accent/10' : event ? 'h-auto w-full justify-start whitespace-normal p-0 text-left text-inherit' : undefined}>{children ?? 'New event'}</Button></PageDrawerTrigger>
    <PageDrawerContent><PageDrawerHeader><PageDrawerTitle>{event ? mayEdit ? 'Edit event' : 'Event' : 'New event'}</PageDrawerTitle></PageDrawerHeader>
      {open ? <>
        {event?.link ? <><LinkStatus context={context} event={event} mayEdit={mayEdit} close={close}/><Separator className="my-4"/></> : null}
        <EventForm context={context} workspace={workspace} event={event} startsAt={startsAt} mayEdit={mayEdit && event?.link?.state !== 'conflict'} close={close}/>
      </> : null}
    </PageDrawerContent>
  </PageDrawer>;
}

/**
 * Raises the toast for a command that succeeded, then closes the panel, or keeps it open and
 * refreshes it when Google still needs the person's attention there. A refused command sets only
 * `error`, which the form shows in place with what was typed.
 */
function useSettled(state: CalendarActionState, close: () => void) {
  const router = useRouter();
  useEffect(() => {
    if (!state.savedId || !state.outcome) return;
    const feedback = calendarFeedback(state.outcome);
    if (feedback.tone === 'success') toast.success(feedback.message); else toast.error(feedback.message);
    if (!feedback.keepOpen) close();
    router.refresh();
  }, [state, close, router]);
}

function LinkStatus({ context, event, mayEdit, close }: { context: EventSheetContext; event: CalendarEvent; mayEdit: boolean; close: () => void }) {
  const link = event.link!;
  const [resolved, resolve, resolving] = useActionState(resolveEventConflictAction, { error: null, savedId: null } as CalendarActionState);
  const [retried, retry, retrying] = useActionState(retryEventSendAction, { error: null, savedId: null } as CalendarActionState);
  useSettled(resolved, close);
  useSettled(retried, close);
  const hidden = <><input type="hidden" name="organizationId" value={context.organizationId}/><input type="hidden" name="id" value={event.id}/></>;
  return <section aria-label="Google Calendar" className="space-y-2 text-sm">
    <p><span className="font-medium">{context.calendarNames[link.resourceId] ?? 'Google Calendar'}</span> · {LINK_STATES[link.state]}</p>
    {link.state === 'error' && link.lastError ? <p role="alert">{link.lastError}</p> : null}
    {link.state === 'conflict' && link.conflict ? <>
      <p>{link.conflict.deleted ? 'Deleted in Google.' : `In Google: ${link.conflict.title ?? 'Untitled'}, ${link.conflict.allDay
        ? [link.conflict.startDate, link.conflict.endDate].filter(Boolean).join(' – ') : when(link.conflict.startsAt, link.conflict.endsAt, context.timezone)}`}</p>
      {mayEdit ? <form action={resolve} className="flex flex-wrap gap-2">{hidden}
        <Button type="submit" name="keep" value="gildops" tone="secondary" disabled={resolving}>Keep this version</Button>
        <Button type="submit" name="keep" value="google" tone="secondary" disabled={resolving}>{link.conflict.deleted ? 'Cancel this event' : 'Keep Google’s version'}</Button>
      </form> : null}
      <FormError>{resolved.error}</FormError>
    </> : null}
    {link.state === 'error' && mayEdit ? <form action={retry}>{hidden}<Button type="submit" tone="secondary" disabled={retrying}>Send again</Button><FormError>{retried.error}</FormError></form> : null}
  </section>;
}

function EventForm({ context, workspace, event, startsAt, mayEdit, close }: {
  context: EventSheetContext; workspace?: WorkspaceKey; event?: CalendarEvent; startsAt: string; mayEdit: boolean; close: () => void;
}) {
  const [state, action, pending] = useActionState(saveEventAction, { error: null, savedId: null });
  const prefix = useId();
  useSettled(state, close);
  // A refused save keeps what was typed (docs/ui-system.md, drawer forms).
  const { onSubmit, errorRef } = useDrawerFormSubmit(action, state, pending);
  const assignee = event ? event.assigneeMembershipId ?? '' : '';
  const assignable = context.mayAssign ? context.assignees : context.assignees.filter(member => member.id === context.viewerMembershipId);
  const offerTargets = !event?.link && context.publishTargets.length > 0;
  const defaultTarget = context.publishTargets.find(target => target.workspace === (event?.workspace ?? workspace))?.resourceId ?? '';
  return <form onSubmit={onSubmit} className="space-y-4">
    <input type="hidden" name="organizationId" value={context.organizationId}/>{event?<input type="hidden" name="workspace" value={event.workspace}/>:null}<input type="hidden" name="id" value={event?.id ?? ''}/>
    {event?.link && event.link.state !== 'detached' ? <input type="hidden" name="linked" value="1"/> : null}
    {/* Without the assign permission an existing assignee is kept as it is; the database refuses any change. */}
    {event && !context.mayAssign ? <input type="hidden" name="assignee" value={assignee}/> : null}
    <fieldset disabled={!mayEdit} className="space-y-4">
      {!event?<FormField id={`${prefix}-workspace`} label="Workspace">{props=><SelectField {...props} name="workspace" required defaultValue={workspace??''} options={[{value:'',label:'Choose workspace'},...WORKSPACES.map(item=>({value:item.key,label:item.label}))]}/>}</FormField>:null}
      <FormField id={`${prefix}-title`} label="Title">{props => <TextInput {...props} name="title" required maxLength={200} defaultValue={event?.title}/>}</FormField>
      <CheckboxField id={`${prefix}-all-day`} name="allDay" label="All day" defaultChecked={event?.allDay ?? false} disabled={!mayEdit}/>
      <FormField id={`${prefix}-start`} label="Starts" hint={context.timezone}>{props => <TextInput {...props} name="startsAt" type="datetime-local" required defaultValue={localInput(event?.startsAt ?? startsAt, context.timezone)}/>}</FormField>
      <FormField id={`${prefix}-end`} label="Ends">{props => <TextInput {...props} name="endsAt" type="datetime-local" required defaultValue={localInput(event?.endsAt ?? new Date(Date.parse(startsAt) + 3600000).toISOString(), context.timezone)}/>}</FormField>
      {context.mayAssign || !event ? <FormField id={`${prefix}-assignee`} label="Assigned to" optional>{props => <SelectField {...props} name="assignee" defaultValue={assignee}
        options={[{ value: '', label: 'Nobody' }, ...assignable.map(member => ({ value: member.id, label: member.displayName }))]}/>}</FormField>
        : <p className="text-sm">Assigned to {context.assignees.find(member => member.id === assignee)?.displayName ?? 'nobody'}</p>}
      {offerTargets ? <FormField id={`${prefix}-google`} label="Google calendar" optional>{props => <SelectField {...props} name="googleResourceId" defaultValue={defaultTarget}
        options={[{ value: '', label: 'GildOps only' }, ...context.publishTargets.map(target => ({ value: target.resourceId, label: target.name }))]}/>}</FormField> : null}
      <FormField id={`${prefix}-notes`} label="Notes" optional>{props => <TextArea {...props} name="notes" rows={4} maxLength={10000} defaultValue={event?.notes ?? ''}/>}</FormField>
    </fieldset>
    <div ref={errorRef} tabIndex={-1} className="outline-none"><FormError>{state.error}</FormError></div>
    {mayEdit ? <div className="flex flex-wrap gap-2"><Button type="submit" disabled={pending}>Save event</Button>{event ? <Button type="submit" tone="danger" name="intent" value="cancel" formNoValidate disabled={pending}>Cancel event</Button> : null}</div> : null}
  </form>;
}
