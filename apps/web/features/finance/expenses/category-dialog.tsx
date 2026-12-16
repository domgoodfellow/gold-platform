'use client';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { TextInput } from '@/components/controls/inputs';
import { FormField } from '@/components/controls/form';
import { DataTable } from '@/components/display/table';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { useGuardedDialogDirty } from '@/components/panels/guarded-dialog';
import type { ExpenseCategory } from '@/lib/domain/finance/expenses';
import { TransactionDialog, CancelButton, TransactionError } from '../transactions/transaction-dialog';
import { initializeExpenseCategories, saveExpenseCategory } from './actions';

export function ExpenseCategoriesDialog({ organizationId }: { organizationId: string }) {
  return <TransactionDialog label="Manage categories">{() => <CategoryBody organizationId={organizationId} />}</TransactionDialog>;
}
function CategoryBody({ organizationId }: { organizationId: string }) {
  const router = useRouter(); const [rows, setRows] = useState<ExpenseCategory[]>([]); const [name, setName] = useState('');
  const [selected, setSelected] = useState<ExpenseCategory | null>(null); const [error, setError] = useState<string | null>(null);
  const dirty = name !== (selected?.name ?? '');
  const [pending, start] = useTransition(); const errorRef = useRef<HTMLDivElement>(null);
  useGuardedDialogDirty(dirty);
  useEffect(() => { let active = true; initializeExpenseCategories(organizationId).then(result => { if (active) setRows(result); }).catch(() => { if (active) setError('Categories could not load. Close and try again.'); }); return () => { active = false; }; }, [organizationId]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  const save = (archived: boolean) => start(async () => {
    try {
      const result = await saveExpenseCategory({ organizationId, id: selected?.id, name, archived });
      if (result.error) { setError(result.error); return; }
      setRows(result.categories!); setName(''); setSelected(null); setError(null); toast.success('Category saved.'); router.refresh();
    } catch { setError('Category could not be saved. Try again.'); }
  });
  return <><StepHeader title="Expense categories" /><DialogBody><div className="flex flex-col gap-4">
    <TransactionError error={error} errorRef={errorRef} />
    <form onSubmit={event => { event.preventDefault(); save(false); }} className="flex flex-wrap items-end gap-2">
      <FormField id="expense-category-name" label="Category name">{props => <TextInput {...props} required maxLength={100} value={name} onChange={event => setName(event.target.value)} disabled={pending} />}</FormField>
      <Button disabled={pending || !name.trim()} type="submit">{selected ? 'Save category' : 'Create category'}</Button>
      {selected ? <><Button tone="secondary" disabled={pending} onClick={() => { setName(''); setSelected(null); }}>Cancel edit</Button><Button tone="secondary" disabled={pending || Boolean(selected.archived_at)} onClick={() => save(true)}>Archive category</Button></> : null}
    </form>
    <DataTable rows={rows} rowKey={row => row.id} empty="No expense categories." columns={[
      { key: 'name', header: 'Category', emphasis: 'primary', cell: row => row.name },
      { key: 'status', header: 'Status', cell: row => row.archived_at ? 'Archived' : 'Active' },
      { key: 'edit', header: 'Edit', cell: row => <Button tone="secondary" size="small" disabled={pending || dirty} onClick={() => { setSelected(row); setName(row.name); }}>Edit {row.name}</Button> },
    ]} />
  </div></DialogBody><DialogFooterBar><CancelButton label="Done" /></DialogFooterBar></>;
}
