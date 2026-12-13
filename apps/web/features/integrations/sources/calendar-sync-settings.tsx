'use client';
import { useActionState, useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { FormError, FormField } from '@/components/controls/form';
import { SelectField } from '@/components/controls/select-field';
import { configureCalendarSyncAction } from '@/features/calendar/sync-actions';
import { CALENDAR_MODE_LABELS, CONFLICT_POLICY_LABELS, type CalendarMode, type ConflictPolicy } from '@/lib/domain/calendar/connected-calendars';
import { WORKSPACES, type WorkspaceKey } from '@/lib/navigation/workspaces';

/** How GildOps treats one selected Google calendar (ADR-065). The database refuses what this account cannot do. */
export function CalendarSyncSettings({ organizationId, resourceId, mode, conflictPolicy, workspace }: {
  organizationId: string; resourceId: string; mode: CalendarMode; conflictPolicy: ConflictPolicy; workspace: WorkspaceKey | null;
}) {
  const [state, action, pending] = useActionState(configureCalendarSyncAction, { error: null, saved: 0 });
  const [chosen, setChosen] = useState<CalendarMode>(mode);
  const prefix = useId();
  useEffect(() => { if (state.saved) toast.success('Calendar settings saved'); }, [state.saved]);
  return <form action={action} className="mt-3 max-w-xl space-y-4">
    <input type="hidden" name="organizationId" value={organizationId}/><input type="hidden" name="resourceId" value={resourceId}/>
    <FormField id={`${prefix}-mode`} label="Mode">{props => <SelectField {...props} name="mode" value={chosen} onValueChange={value => setChosen(value as CalendarMode)}
      options={(Object.keys(CALENDAR_MODE_LABELS) as CalendarMode[]).map(value => ({ value, label: CALENDAR_MODE_LABELS[value] }))}/>}</FormField>
    {chosen !== 'import' ? <FormField id={`${prefix}-workspace`} label="Workspace" hint={chosen === 'two_way' ? 'Events from this calendar belong here.' : 'New events here default to this calendar.'}>
      {props => <SelectField {...props} name="workspace" required defaultValue={workspace ?? ''}
        options={[{ value: '', label: 'Choose workspace' }, ...WORKSPACES.map(item => ({ value: item.key, label: item.label }))]}/>}</FormField> : null}
    {chosen === 'two_way' ? <FormField id={`${prefix}-conflict`} label="When an event changed in both places">{props => <SelectField {...props} name="conflictPolicy" defaultValue={conflictPolicy}
      options={(Object.keys(CONFLICT_POLICY_LABELS) as ConflictPolicy[]).map(value => ({ value, label: CONFLICT_POLICY_LABELS[value] }))}/>}</FormField>
      : <input type="hidden" name="conflictPolicy" value={conflictPolicy}/>}
    <FormError>{state.error}</FormError>
    <Button type="submit" tone="secondary" disabled={pending}>Save</Button>
  </form>;
}
