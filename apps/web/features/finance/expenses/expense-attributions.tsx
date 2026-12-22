'use client';
import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { useGuardedDialogDirty } from '@/components/panels/guarded-dialog';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { ChoiceRow, RecordPicker } from '@/components/patterns/transaction-review';
import { ATTRIBUTION_KINDS, ATTRIBUTION_LABELS, mayAttribute, type AttributionChoice, type AttributionKind, type ExpenseAttribution } from '@/lib/domain/finance/expense-attributions';
import { choiceStatus } from '../transactions/use-finance-record';
import { CancelButton, TransactionDialog, TransactionError } from '../transactions/transaction-dialog';
import { expenseAttributionChoices, linkExpenseRecord, unlinkExpenseRecord } from './actions';

const NOUN: Record<AttributionKind, string> = { contact: 'contacts', work_item: 'Work items', work_type: 'Work types', campaign: 'campaigns' };

/** The records an expense was incurred for, each opening its own record where the viewer's role can read it. */
export function ExpenseAttributions({ organizationId, expenseId, attributions, mayManage, capabilities }: {
  organizationId: string; expenseId: string; attributions: ExpenseAttribution[]; mayManage: boolean; capabilities: readonly string[];
}) {
  const router = useRouter(); const [pending, start] = useTransition();
  const kinds = ATTRIBUTION_KINDS.filter(kind => mayAttribute(kind, capabilities));
  const unlink = (attribution: ExpenseAttribution) => start(async () => {
    const result = await unlinkExpenseRecord({ organizationId, attributionId: attribution.id });
    if (result.error) { toast.error(result.error); return; }
    toast.success('Link removed.'); router.refresh();
  });
  return <section className="flex flex-col gap-2">
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-sm font-semibold">Related records</h3>
      {mayManage && kinds.length ? <LinkRecordDialog organizationId={organizationId} expenseId={expenseId} kinds={kinds} /> : null}
    </div>
    {attributions.length ? <ul aria-label="Related records" className="flex flex-col divide-y divide-border text-sm">
      {attributions.map(attribution => <li key={attribution.id} className="flex items-center justify-between gap-3 py-2">
        <span className="min-w-0 break-words">
          <span className="block text-muted">{ATTRIBUTION_LABELS[attribution.kind]}</span>
          {attribution.href ? <Link className="text-accent-text underline" href={attribution.href}>{attribution.name}</Link> : <span>Not available to your role</span>}
        </span>
        {mayManage ? <Button tone="secondary" size="tiny" disabled={pending} aria-label={`Remove link to ${attribution.name ?? ATTRIBUTION_LABELS[attribution.kind]}`} onClick={() => unlink(attribution)}>Remove</Button> : null}
      </li>)}
    </ul> : <p className="text-sm text-muted">None</p>}
  </section>;
}

function LinkRecordDialog({ organizationId, expenseId, kinds }: { organizationId: string; expenseId: string; kinds: AttributionKind[] }) {
  return <TransactionDialog label="Link record">{close => <LinkRecordBody organizationId={organizationId} expenseId={expenseId} kinds={kinds} close={close} />}</TransactionDialog>;
}

function LinkRecordBody({ organizationId, expenseId, kinds, close }: { organizationId: string; expenseId: string; kinds: AttributionKind[]; close: () => void }) {
  const router = useRouter();
  const [kind, setKind] = useState<AttributionKind>(kinds[0]); const [q, setQ] = useState(''); const [selected, setSelected] = useState('');
  const [choices, setChoices] = useState<{ total: number; rows: AttributionChoice[] } | null>(null); const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null); const [pending, start] = useTransition(); const errorRef = useRef<HTMLDivElement>(null);
  useGuardedDialogDirty(Boolean(selected) && !pending);
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setSearching(true);
      expenseAttributionChoices(organizationId, kind, q)
        .then(result => { if (active) { setChoices(result); setError(null); } })
        .catch(() => { if (active) setError('Records could not be loaded. Try searching again.'); })
        .finally(() => { if (active) setSearching(false); });
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [organizationId, kind, q]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  const choose = (next: AttributionKind) => { setKind(next); setSelected(''); setQ(''); setChoices(null); };
  const link = () => start(async () => {
    const result = await linkExpenseRecord({ organizationId, expenseId, kind, targetId: selected });
    if (result.error) { setError(result.error); return; }
    toast.success('Record linked.'); close(); router.refresh();
  });
  return <>
    <StepHeader title="Link record" />
    <DialogBody><div className="flex flex-col gap-4"><TransactionError error={error} errorRef={errorRef} />
      {kinds.length > 1 ? <ChoiceRow legend="Record type" value={kind} onChange={choose} options={kinds.map(value => ({ value, label: ATTRIBUTION_LABELS[value] }))} /> : null}
      <RecordPicker legend={ATTRIBUTION_LABELS[kind]} search={{ value: q, onChange: setQ, label: `Search ${NOUN[kind]}` }}
        choices={choices?.rows ?? []} selected={selected} onSelect={setSelected} status={choiceStatus(searching, choices, NOUN[kind])} />
      {kind === 'work_item' ? <p className="text-xs text-muted">Costs already recorded on the Work item stay Work costs. Linking does not add this expense to them.</p> : null}
    </div></DialogBody>
    <DialogFooterBar><Button disabled={pending || !selected} onClick={link}>{pending ? 'Linking…' : 'Link record'}</Button><CancelButton /></DialogFooterBar>
  </>;
}
