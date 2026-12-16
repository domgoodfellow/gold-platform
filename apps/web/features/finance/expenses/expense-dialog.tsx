'use client';
import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { TextInput, TextArea } from '@/components/controls/inputs';
import { FormField } from '@/components/controls/form';
import { SelectField } from '@/components/controls/select-field';
import { useGuardedDialogDirty } from '@/components/panels/guarded-dialog';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { ConfirmationPanel, MoneyTotals, RecordSummary } from '@/components/patterns/transaction-review';
import { CurrencyField } from '@/features/locale/locale-fields';
import { CLASSIFICATION_LABELS, expenseEntry, type ExpenseCategory, type ExpenseDraft, type ExpenseRecord } from '@/lib/domain/finance/expenses';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { moneyInputText } from '@/lib/domain/pricing/money-input';
import { CancelButton, TransactionDialog, TransactionError } from '../transactions/transaction-dialog';
import { initializeExpenseCategories, saveExpense } from './actions';

type Props = { organizationId: string; currency: string | null; today: string; original?: ExpenseRecord; mode?: 'record' | 'correct' | 'reverse' | 'reclassify'; tone?: 'primary' | 'secondary' };
const LABEL = { record: 'Record expense', correct: 'Correct expense', reverse: 'Reverse expense', reclassify: 'Reclassify expense' } as const;
export function ExpenseDialog(props: Props) {
  return <TransactionDialog label={LABEL[props.mode ?? 'record']} tone={props.tone ?? 'secondary'}>{close => <ExpenseBody {...props} close={close} />}</TransactionDialog>;
}

function ExpenseBody({ organizationId, currency, today, original, mode = 'record', close }: Props & { close: () => void }) {
  const router = useRouter(); const params = useSearchParams(); const id = useId();
  const [requestId] = useState(() => crypto.randomUUID());
  const [initial] = useState<ExpenseDraft>(() => ({ supplier: original?.supplier ?? '', description: original?.description ?? '',
    amount: original ? moneyInputText(original.amount_minor, original.currency) : '',
    currency: original?.currency ?? currency ?? '', incurred_on: original?.incurred_on ?? today,
    classification: original?.classification ?? 'unclassified', category_id: original?.category_id ?? '',
    source_reference: original?.source_reference ?? '', document_id: original?.document_id ?? '', notes: original?.notes ?? '', reason: '' }));
  const [draft, setDraft] = useState(initial); const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [step, setStep] = useState<'entry' | 'review'>('entry'); const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition(); const [done, setDone] = useState(false); const errorRef = useRef<HTMLDivElement>(null);
  useGuardedDialogDirty(!done && (JSON.stringify(draft) !== JSON.stringify(initial) || step === 'review'));
  useEffect(() => { let active = true; initializeExpenseCategories(organizationId).then(result => { if (active) setCategories(result); }).catch(() => { if (active) setError('Categories could not load. Close and try again.'); }); return () => { active = false; }; }, [organizationId]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  const update = (key: keyof ExpenseDraft, value: string) => setDraft(current => ({ ...current, [key]: value }));
  const review = () => {
    try { if (mode !== 'reverse') expenseEntry(draft); if (mode !== 'record' && !draft.reason?.trim()) throw new Error('Enter a correction reason.'); setError(null); setStep('review'); }
    catch (problem) { setError(problem instanceof Error ? problem.message : 'Complete the expense fields.'); }
  };
  const record = () => start(async () => {
    try {
      const result = await saveExpense({ organizationId, requestId, mode, originalId: original?.id, entry: draft, confirmed: true });
      if (result.error) { setError(result.error); return; }
      setDone(true); toast.success(mode === 'record' ? 'Expense recorded.' : 'Expense correction recorded.');
      const next = new URLSearchParams(params); next.set('expense', result.id!);
      close(); router.push(`/organizations/${organizationId}/finance/expenses?${next}`, { scroll: false }); router.refresh();
    } catch { setError('The expense could not be saved. Try again with the same draft.'); }
  });
  const fixed = mode === 'reclassify' || mode === 'reverse';
  const field = (key: keyof ExpenseDraft, label: string, optional = false, type = 'text') => <FormField key={key} id={`${id}-${key}`} label={label} optional={optional}>{props => <TextInput {...props} type={type} value={draft[key] ?? ''} disabled={pending || (fixed && key !== 'reason')} onChange={event => update(key, event.target.value)} maxLength={key === 'reason' ? 1000 : key === 'description' || key === 'source_reference' ? 500 : 200} />}</FormField>;
  let minor: number | null = null; try { minor = expenseEntry(draft).amount_minor; } catch { /* Entry validation appears on Review. */ }
  return <>
    <StepHeader title={LABEL[mode]} steps={['Enter', 'Review and confirm']} current={step === 'entry' ? 0 : 1} />
    <DialogBody><div className="flex flex-col gap-4"><TransactionError error={error} errorRef={errorRef} />
      {step === 'entry' ? <form id={`${id}-entry`} onSubmit={event => { event.preventDefault(); review(); }} className="grid gap-3 sm:grid-cols-2">
        {mode !== 'reverse' ? <>
          {field('supplier', 'Supplier / payee')}{field('description', 'Description')}
          <FormField id={`${id}-amount`} label="Amount">{props => <TextInput {...props} inputMode="decimal" value={draft.amount} disabled={fixed || pending} onChange={event => update('amount', event.target.value)} />}</FormField>
          {fixed ? field('currency', 'Currency') : <CurrencyField id={`${id}-currency`} value={draft.currency} onChange={value => setDraft(current => ({ ...current, currency: value, amount: '' }))} hint="" />}
          {field('incurred_on', 'Incurred date', false, 'date')}
          <FormField id={`${id}-classification`} label="Classification">{props => <SelectField {...props} disabled={pending} value={draft.classification} onValueChange={value => update('classification', value)} options={Object.entries(CLASSIFICATION_LABELS).map(([value, label]) => ({ value, label }))} />}</FormField>
          <FormField id={`${id}-category`} label="Category">{props => <SelectField {...props} disabled={pending || !categories.length} placeholder={categories.length ? 'Choose category' : 'Loading categories…'} value={draft.category_id} onValueChange={value => update('category_id', value)} options={categories.filter(category => !category.archived_at || category.id === original?.category_id).map(category => ({ value: category.id, label: `${category.name}${category.archived_at ? ' (archived)' : ''}` }))} />}</FormField>
          {!fixed ? <>{field('source_reference', 'External source reference', true)}{field('document_id', 'Existing document ID', true)}
            <FormField id={`${id}-notes`} label="Notes" optional>{props => <TextArea {...props} maxLength={4000} value={draft.notes} onChange={event => update('notes', event.target.value)} />}</FormField></> : null}
        </> : <RecordSummary title={original!.description} facts={[{ label: 'Supplier', value: original!.supplier }, { label: 'Amount', value: formatMoney(original!.amount_minor, original!.currency) }]} />}
        {mode !== 'record' ? field('reason', 'Correction reason') : null}
      </form> : <>
        <RecordSummary title={draft.description} facts={[{ label: 'Supplier', value: draft.supplier }, { label: 'Incurred', value: draft.incurred_on }, { label: 'Classification', value: CLASSIFICATION_LABELS[draft.classification] }, { label: 'Category', value: categories.find(category => category.id === draft.category_id)?.name ?? original?.category_name }, { label: 'Currency', value: draft.currency }]}>
          <MoneyTotals label="Expense amount" rows={[{ label: mode === 'reverse' ? 'Reversal' : 'Expense', value: minor === null ? formatMoney(original!.amount_minor, original!.currency) : formatMoney(minor, draft.currency), emphasis: true }]} />
        </RecordSummary>
        <ConfirmationPanel title="Confirm expense" statement={mode === 'record' ? 'Records an incurred expense. No account movement or payment is created.' : 'Retains the original expense and records a linked reversal and, where applicable, a replacement.'} consequences={[draft.reason || '', draft.source_reference ? `External source: ${draft.source_reference}` : '', draft.document_id ? `Document: ${draft.document_id}` : '', draft.notes ? `Notes: ${draft.notes}` : ''].filter(Boolean)} />
      </>}
    </div></DialogBody>
    <DialogFooterBar><CancelButton />{step === 'entry' ? <Button type="submit" form={`${id}-entry`} disabled={pending || !categories.length && mode !== 'reverse'}>Review expense</Button> : <><Button tone="secondary" disabled={pending} onClick={() => setStep('entry')}>Back</Button><Button disabled={pending} onClick={record}>{pending ? 'Saving…' : 'Confirm and save'}</Button></>}</DialogFooterBar>
  </>;
}
