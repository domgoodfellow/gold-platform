'use client';
import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PageDrawer, PageDrawerBody, PageDrawerContent, PageDrawerFooter, PageDrawerHeader, PageDrawerTitle } from '@/components/panels/page-drawer';
import { LineItems, MoneyTotals, RecordSummary } from '@/components/patterns/transaction-review';
import { CLASSIFICATION_LABELS, type ExpenseRecord } from '@/lib/domain/finance/expenses';
import type { ExpenseAttribution } from '@/lib/domain/finance/expense-attributions';
import { ExpenseAttributions } from './expense-attributions';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { ExpenseDialog } from './expense-dialog';

export function ExpenseInspectorFocusReturn() {
  const params = useSearchParams(); const selected = params.get('expense');
  useEffect(() => {
    if (selected) return;
    const id = sessionStorage.getItem('expense-inspector-return');
    if (!id) return;
    sessionStorage.removeItem('expense-inspector-return');
    const timers = [0, 100, 400].map(delay => setTimeout(() => {
      const target = [...document.querySelectorAll<HTMLElement>('[data-inspect-expense]')].find(node => node.dataset.inspectExpense === id && node.offsetParent !== null);
      target?.focus();
    }, delay));
    return () => timers.forEach(clearTimeout);
  }, [selected]);
  return null;
}
export function ExpenseInspector({ organizationId, row, history, reversed, attributions, mayManage, capabilities, today, closeHref, timezone }: {
  organizationId: string; row: ExpenseRecord; history: ExpenseRecord[]; reversed: boolean; attributions: ExpenseAttribution[]; mayManage: boolean; capabilities: readonly string[]; today: string; closeHref: string; timezone: string;
}) {
  const router = useRouter();
  const close = () => { sessionStorage.setItem('expense-inspector-return', row.id); router.push(closeHref, { scroll: false }); };
  const date = (value: string) => new Intl.DateTimeFormat('en-CA', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
  return <PageDrawer widthKey="finance.expense.preview" open onOpenChange={open => { if (!open) close(); }}><PageDrawerContent>
    <PageDrawerHeader><PageDrawerTitle>Expense</PageDrawerTitle></PageDrawerHeader>
    <PageDrawerBody><div className="flex flex-col gap-4">
      <RecordSummary title={row.description} facts={[
        { label: 'Supplier', value: row.supplier }, { label: 'Incurred', value: row.incurred_on },
        { label: 'Classification', value: CLASSIFICATION_LABELS[row.classification] }, { label: 'Category recorded', value: row.category_name },
        { label: 'Currency', value: row.currency }, { label: 'Status', value: row.correction_of ? 'Reversal' : reversed ? 'Corrected / reversed' : 'Recorded' },
      ]}><MoneyTotals label="Posted expense" rows={[{ label: row.correction_of ? 'Reversal' : 'Amount', value: formatMoney(row.correction_of ? -row.amount_minor : row.amount_minor, row.currency), emphasis: true }]} /></RecordSummary>
      <dl className="grid gap-3 break-words text-sm">
        <div><dt className="text-muted">Record ID</dt><dd>{row.id}</dd></div>
        <div><dt className="text-muted">External source reference</dt><dd>{row.source_reference || 'None'}</dd></div>
        <div><dt className="text-muted">Document</dt><dd>{row.document_id ? <Link className="text-accent-text underline" href={`/organizations/${organizationId}/documents/${row.document_id}/download`}>Download linked document</Link> : 'None'}</dd></div>
        <div><dt className="text-muted">Notes</dt><dd className="whitespace-pre-wrap">{row.notes || 'None'}</dd></div>
        <div><dt className="text-muted">Recorded</dt><dd>{date(row.created_at)}</dd></div>
        <div><dt className="text-muted">Recorded by</dt><dd>{row.created_by}</dd></div>
      </dl>
      <ExpenseAttributions organizationId={organizationId} expenseId={row.id} attributions={attributions} mayManage={mayManage} capabilities={capabilities} />
      <section><h3 className="text-sm font-semibold">Audit and correction history</h3>
        <LineItems label="Expense history" items={history.map(entry => ({ key: entry.id,
          description: entry.correction_of ? 'Reversal' : entry.replacement_of ? 'Replacement' : 'Original expense',
          detail: <><span className="block">{date(entry.created_at)} · {CLASSIFICATION_LABELS[entry.classification]} · {entry.category_name}</span><span className="block break-all">{entry.created_by}</span>{entry.reason ? <span className="block">{entry.reason}</span> : null}<Link className="text-accent-text underline" href={`${closeHref}${closeHref.includes('?') ? '&' : '?'}expense=${entry.id}`}>Inspect record</Link></>,
          amount: formatMoney(entry.correction_of ? -entry.amount_minor : entry.amount_minor, entry.currency), tone: entry.correction_of ? 'correction' : undefined }))} />
      </section>
    </div></PageDrawerBody>
    {mayManage && !reversed && !row.correction_of ? <PageDrawerFooter><ExpenseDialog organizationId={organizationId} currency={row.currency} today={today} original={row} mode="correct" /><ExpenseDialog organizationId={organizationId} currency={row.currency} today={today} original={row} mode="reclassify" /><ExpenseDialog organizationId={organizationId} currency={row.currency} today={today} original={row} mode="reverse" /></PageDrawerFooter> : null}
  </PageDrawerContent></PageDrawer>;
}
