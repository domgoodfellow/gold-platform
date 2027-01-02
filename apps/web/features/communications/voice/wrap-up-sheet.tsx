'use client';

import { useId, useState } from 'react';
import { ClipboardCheck } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { PageDrawer, PageDrawerActions, PageDrawerBody, PageDrawerClose, PageDrawerContent, PageDrawerFooter, PageDrawerHeader, PageDrawerTitle, PageDrawerTrigger } from '@/components/panels/page-drawer';
import type { Call } from '@/lib/domain/reception/calls';
import type { CallOutcome } from '@/lib/domain/reception/outcomes';
import { WrapUpCallForm } from './wrap-up-form';

/**
 * A row action in a list of calls. Save and Cancel stay in the drawer's footer; changed notes or
 * outcome are asked about before the drawer closes. The drawer closes once the outcome is saved
 * (the form says so), and `onSaved` is told.
 */
export function WrapUpCallSheet({ organizationId, call, outcomes, askDuration = false, onSaved }: { organizationId: string; call: Pick<Call, 'id' | 'note' | 'outcome'>; outcomes: CallOutcome[]; askDuration?: boolean; onSaved?: () => void }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const formId = useId();
  return (
    <PageDrawer widthKey="communications.call.wrap-up" open={open} onOpenChange={setOpen}>
      <PageDrawerTrigger asChild><Button type="button" tone="text" size="small" className="@max-[40rem]/dialer:min-h-11 @max-[40rem]/dialer:border-border @max-[40rem]/dialer:px-3"><ClipboardCheck aria-hidden /> Wrap up</Button></PageDrawerTrigger>
      <PageDrawerContent>
        <PageDrawerHeader><PageDrawerTitle>Wrap up call</PageDrawerTitle></PageDrawerHeader>
        <PageDrawerBody>
          <WrapUpCallForm formId={formId} onPendingChange={setPending} organizationId={organizationId} callId={call.id} outcomes={outcomes} note={call.note} outcomeId={call.outcome?.id ?? null} askDuration={askDuration} onSaved={() => { setOpen(false); onSaved?.(); }} />
        </PageDrawerBody>
        <PageDrawerFooter>
          <PageDrawerActions
            secondary={<PageDrawerClose asChild><Button type="button" tone="secondary">Cancel</Button></PageDrawerClose>}
            primary={<Button type="submit" form={formId} disabled={pending}>{pending ? 'Saving…' : 'Save outcome'}</Button>}
          />
        </PageDrawerFooter>
      </PageDrawerContent>
    </PageDrawer>
  );
}
