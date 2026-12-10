'use client';

import { useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { PageDrawer, PageDrawerContent, PageDrawerDescription, PageDrawerHeader, PageDrawerTitle, PageDrawerTrigger } from '@/components/panels/page-drawer';
import type { Call } from '@/lib/domain/reception/calls';
import type { CallOutcome } from '@/lib/domain/reception/outcomes';
import { WrapUpCallForm } from './wrap-up-form';

/**
 * A row action in a list of calls. The drawer closes once the outcome is saved (the form says so), and `onSaved` is told.
 */
export function WrapUpCallSheet({ organizationId, call, outcomes, askDuration = false, onSaved }: { organizationId: string; call: Pick<Call, 'id' | 'note' | 'outcome'>; outcomes: CallOutcome[]; askDuration?: boolean; onSaved?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <PageDrawer open={open} onOpenChange={setOpen}>
      <PageDrawerTrigger asChild><Button type="button" tone="text" size="small"><ClipboardCheck aria-hidden /> Wrap up</Button></PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>Wrap up call</PageDrawerTitle><PageDrawerDescription className="sr-only">Record how the call went.</PageDrawerDescription></PageDrawerHeader>
        <div><WrapUpCallForm organizationId={organizationId} callId={call.id} outcomes={outcomes} note={call.note} outcomeId={call.outcome?.id ?? null} askDuration={askDuration} onSaved={() => { setOpen(false); onSaved?.(); }} /></div>
      </PageDrawerContent>
    </PageDrawer>
  );
}
