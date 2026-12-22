import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { CollectionToolbar } from '@/components/patterns/collection-toolbar';
import { DataTable } from '@/components/display/table';
import { Pager } from '@/components/patterns/pager';
import { TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { FormField } from '@/components/controls/form';
import { requireOperatingArea } from '@/lib/route/workspace-configuration';
import { CLASSIFICATION_LABELS, EXPENSE_SORTS, expenseCategories, expenseQuery, inspectExpense, listExpenses } from '@/lib/domain/finance/expenses';
import { formatMoney } from '@/lib/domain/work-items/consumption';
import { todayInZone } from '@/lib/domain/scheduling/window';
import { pageHref, pageWindow } from '@/lib/route/pagination';
import { ExpenseDialog } from '@/features/finance/expenses/expense-dialog';
import { ExpenseCategoriesDialog } from '@/features/finance/expenses/category-dialog';
import { ExpenseInspector, ExpenseInspectorFocusReturn } from '@/features/finance/expenses/expense-inspector';

export default async function ExpensesPage({ params, searchParams }: PageProps<'/organizations/[organizationId]/finance/expenses'>) {
  const { organizationId } = await params;
  const { db, organization } = await requireOperatingArea(organizationId, 'finance-expenses');
  const raw = await searchParams; const query = expenseQuery(raw);
  const base = `/organizations/${organizationId}/finance/expenses`;
  const filters = new URLSearchParams(Object.entries(query).filter(([key, value]) => key !== 'page' && value !== '' && !(key === 'sort' && value === 'newest')).map(([key, value]) => [key, String(value)]));
  const [collection, categories, inspected] = await Promise.all([listExpenses(db, organizationId, query), expenseCategories(db, organizationId), typeof raw.expense === 'string' ? inspectExpense(db, organizationId, raw.expense) : null]);
  if (raw.expense && !inspected) notFound();
  const at = pageWindow({ page: query.page, pageSize: 25, total: collection.total });
  if (query.page !== at.page) redirect(pageHref(base, { ...raw }, at.page));
  const closeHref = pageHref(base, filters, at.page);
  const mayManage = organization.capabilities.includes('financial_record.manage');
  const today = todayInZone(organization.timezone);
  const active = Object.entries(query).filter(([key, value]) => !['page', 'sort'].includes(key) && value !== '').map(([key, value]) => {
    const next = new URLSearchParams(filters); next.delete(key);
    return { key, label: `${key === 'q' ? 'Search' : key}: ${key === 'classification' ? CLASSIFICATION_LABELS[value as keyof typeof CLASSIFICATION_LABELS] : key === 'category' ? categories.find(category => category.id === value)?.name ?? value : value}`, removeHref: pageHref(base, next, 1) };
  });
  return <AppPage>
    <CollectionHeader title="Expenses" crumbs={[{ label: 'Finance', href: `/organizations/${organizationId}/finance` }]} actions={mayManage ? <><ExpenseCategoriesDialog organizationId={organizationId} /><ExpenseDialog organizationId={organizationId} currency={organization.currency} today={today} tone="primary" /></> : null} />
    {collection.totals.length ? <section aria-label="Classification totals" className="flex flex-wrap gap-x-6 gap-y-3">{collection.totals.map(total => {
      const amount = Number(total.amount_minor);
      return <dl key={`${total.currency}-${total.classification}`} className="min-w-0"><dt className="text-sm text-muted">{CLASSIFICATION_LABELS[total.classification]} · {total.currency}</dt><dd className="text-right font-medium tabular-nums">{Number.isSafeInteger(amount) ? formatMoney(amount, total.currency) : `${total.amount_minor} minor units ${total.currency}`}</dd></dl>;
    })}</section> : null}
    <CollectionToolbar action={base} search={{ name: 'q', value: query.q, label: 'Search expenses' }} active={active} filterCount={active.filter(item => item.key !== 'q').length} resetHref={base}
      sort={<SelectField aria-label="Sort expenses" name="sort" defaultValue={query.sort} options={Object.entries(EXPENSE_SORTS).map(([value, label]) => ({ value, label }))} />}
      filters={<>
        <FormField id="expense-classification-filter" label="Classification">{props => <SelectField {...props} name="classification" defaultValue={query.classification} options={[{ value: '', label: 'All classifications' }, ...Object.entries(CLASSIFICATION_LABELS).map(([value, label]) => ({ value, label }))]} />}</FormField>
        <FormField id="expense-category-filter" label="Category">{props => <SelectField {...props} name="category" defaultValue={query.category} options={[{ value: '', label: 'All categories' }, ...categories.map(category => ({ value: category.id, label: `${category.name}${category.archived_at ? ' (archived)' : ''}` }))]} />}</FormField>
        <FormField id="expense-from" label="Incurred from">{props => <TextInput {...props} type="date" name="from" defaultValue={query.from} />}</FormField>
        <FormField id="expense-to" label="Incurred through">{props => <TextInput {...props} type="date" name="to" defaultValue={query.to} />}</FormField>
        <FormField id="expense-currency" label="Currency">{props => <TextInput {...props} name="currency" maxLength={3} pattern="[A-Z]{3}" placeholder="ISO code" defaultValue={query.currency} />}</FormField>
      </>} />
    <DataTable rows={collection.rows} rowKey={row => row.id} empty={active.length ? 'No expenses match these filters.' : 'No expenses recorded.'} columns={[
      { key: 'description', header: 'Description', emphasis: 'primary', cell: row => <Link data-inspect-expense={row.id} href={`${closeHref}${closeHref.includes('?') ? '&' : '?'}expense=${row.id}`} className="text-accent-text underline underline-offset-4">{row.description}{row.reversed ? ' (corrected / reversed)' : ''}</Link> },
      { key: 'supplier', header: 'Supplier', cell: row => row.supplier },
      { key: 'date', header: 'Incurred date', cell: row => row.incurred_on },
      { key: 'classification', header: 'Classification', cell: row => CLASSIFICATION_LABELS[row.classification] },
      { key: 'category', header: 'Category', cell: row => row.category_name },
      { key: 'amount', header: 'Amount', numeric: true, cell: row => <span className="whitespace-nowrap">{formatMoney(row.amount_minor, row.currency)} <span className="text-muted">{row.currency}</span></span> },
    ]} />
    <Pager label="Expense pages" page={at.page} pageSize={25} total={collection.total} hrefFor={page => pageHref(base, filters, page)} />
    <ExpenseInspectorFocusReturn />
    {inspected ? <ExpenseInspector organizationId={organizationId} {...inspected} mayManage={mayManage} capabilities={organization.capabilities} today={today} closeHref={closeHref} timezone={organization.timezone} /> : null}
  </AppPage>;
}
