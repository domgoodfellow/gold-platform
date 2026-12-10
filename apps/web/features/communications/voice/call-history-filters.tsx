'use client';

import { useRouter } from 'next/navigation';
import { Button } from '@/components/controls/button';
import { SelectField } from '@/components/controls/select-field';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import { callsHref, type CallParams } from './call-filters';

/** One State choice covers the call's status and the two worklists (wrap-up, missed awaiting outcome), which are never combined. */
type StateChoice = '' | 'active' | 'missed' | 'completed' | 'wrap' | 'followup';

/**
 * The call history's filters as one row of equal compact selectors: Direction, State and When, then the
 * number and who handled it where the business has more than one. They wrap only when the pane
 * itself is narrow. Each choice moves to its address straight away, inside the app, so changing a
 * filter never reloads the page (a reload would drop a live call from this browser) and the
 * address stays the one the history is linked by.
 */
export function CallHistoryFilters({ base, params, numbers, members }: {
  base: string;
  params: CallParams;
  numbers: { id: string; e164: string; label: string | null }[];
  members: { id: string; displayName: string }[];
}) {
  const router = useRouter();
  const go = (next: CallParams) => router.push(`${callsHref(base, next)}#call-history`, { scroll: false });
  const state: StateChoice = params.wrap === '1' ? 'wrap' : params.followup === '1' ? 'followup' : params.state ?? '';
  const when = params.from && params.to ? 'range' : params.when ?? '';
  const filtered = Boolean(params.direction || state || when || params.number || params.member);

  return (
    <div role="group" aria-label="Filter call history" className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] items-center gap-2">
      <SelectField
        aria-label="Direction" size="small" className="w-full min-w-0"
        value={params.direction ?? ''}
        onValueChange={(value) => go({ ...params, direction: (value || undefined) as CallParams['direction'] })}
        options={[{ value: '', label: 'Any direction' }, { value: 'inbound', label: 'Inbound' }, { value: 'outbound', label: 'Outbound' }]}
      />
      <SelectField
        aria-label="State" size="small" className="w-full min-w-0"
        value={state}
        onValueChange={(value) => {
          const choice = value as StateChoice;
          go({
            ...params,
            state: choice === 'active' || choice === 'missed' || choice === 'completed' ? choice : undefined,
            wrap: choice === 'wrap' ? '1' : undefined,
            followup: choice === 'followup' ? '1' : undefined,
          });
        }}
        options={[
          { value: '', label: 'Any state' },
          { value: 'active', label: 'Active' },
          { value: 'missed', label: 'Missed' },
          { value: 'completed', label: 'Completed' },
          { value: 'wrap', label: 'Needs wrap-up' },
          { value: 'followup', label: 'Missed awaiting outcome' },
        ]}
      />
      <SelectField
        aria-label="When" size="small" className="w-full min-w-0"
        value={when}
        onValueChange={(value) => go({ ...params, from: undefined, to: undefined, when: (value || undefined) as CallParams['when'] })}
        options={[
          { value: '', label: 'Any time' },
          { value: 'today', label: 'Today' },
          { value: 'week', label: '7 days' },
          { value: 'month', label: '30 days' },
          // A range handed over by a link is shown as it is and can be replaced, not edited here.
          ...(params.from && params.to ? [{ value: 'range', label: `${params.from} to ${params.to}`, disabled: true }] : []),
        ]}
      />
      {numbers.length > 1 ? (
        <SelectField
          aria-label="Number" size="small" className="w-full min-w-0"
          value={params.number ?? ''}
          onValueChange={(value) => go({ ...params, number: value || undefined })}
          options={[{ value: '', label: 'Every number' }, ...numbers.map((number) => ({ value: number.id, label: number.label ?? formatPhoneForDisplay(number.e164) }))]}
        />
      ) : null}
      {members.length > 1 ? (
        <SelectField
          aria-label="Handled by" size="small" className="w-full min-w-0"
          value={params.member ?? ''}
          onValueChange={(value) => go({ ...params, member: value || undefined })}
          options={[{ value: '', label: 'Everyone' }, ...members.map((member) => ({ value: member.id, label: member.displayName }))]}
        />
      ) : null}
      {filtered ? <Button type="button" tone="text" size="small" className="justify-self-start" onClick={() => go(params.q ? { q: params.q } : {})}>Clear</Button> : null}
    </div>
  );
}
