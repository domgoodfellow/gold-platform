import Link from 'next/link';
import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { TextInput } from '@/components/controls/inputs';
import { Button } from '@/components/controls/button';
import { InvoicesTable, QuotesTable, PaymentsTable } from '@/features/finance/collections/finance-tables';
import { readFinanceInvoices, readFinanceQuotes, readFinancePayments } from '@/lib/domain/billing/finance-reads';
import { notFound } from 'next/navigation';
import { loadConfigurationContext } from '@/lib/route/workspace-configuration';
import { requireOrganization } from '@/lib/route/organization';
import { areaAvailable } from '@/lib/navigation/workspaces';
import { Card } from '@/components/surfaces/card';
import { SectionHeading } from '@/components/surfaces/section';

export default async function FinanceSearch({ params, searchParams }: PageProps<'/organizations/[organizationId]/finance/search'>) {
  const { organizationId } = await params;
  await requireOrganization(organizationId);
  const { db, organization, gate } = await loadConfigurationContext(organizationId);
  // Each collection is searched only where its page is offered, so a result never leads to a refused page.
  const offered = (segment: string) => areaAvailable(segment, { enabled: gate.enabledModules, ...gate });
  const show = { invoices: offered('finance-invoices'), quotes: offered('finance-quotes'), payments: offered('finance-payments') };
  if (!show.invoices && !show.quotes && !show.payments) notFound();
  const query = await searchParams, q = typeof query.q === 'string' ? query.q.slice(0,100) : '';
  const [invoices,quotes,payments] = await Promise.all([show.invoices ? readFinanceInvoices(db,organizationId,{q,limit:5}) : null, show.quotes ? readFinanceQuotes(db,organizationId,{q,limit:5}) : null, show.payments ? readFinancePayments(db,organizationId,{q,limit:5}) : null]);
  const base = `/organizations/${organizationId}/finance`;
  const sections = [
    ...(invoices ? [['Invoices','invoices',invoices.total,<InvoicesTable timezone={organization.timezone} key="i" organizationId={organizationId} rows={invoices.rows} empty="No matching invoices." />] as const] : []),
    ...(quotes ? [['Quotes','quotes',quotes.total,<QuotesTable key="q" organizationId={organizationId} rows={quotes.rows} empty="No matching quotes." />] as const] : []),
    ...(payments ? [['Payments','payments',payments.total,<PaymentsTable timezone={organization.timezone} key="p" organizationId={organizationId} rows={payments.rows} empty="No matching payments." />] as const] : []),
  ];
  return <AppPage><CollectionHeader title="Search Finance" crumbs={[{label:'Finance',href:base}]} /><Card as="form" className="flex gap-2 p-0 py-0 flex-row"><TextInput name="q" type="search" aria-label="Search Finance" defaultValue={q} /><Button type="submit">Search</Button></Card>{sections.map(([label,path,count,table]) => <Card as="section" key={path}><div className="mb-3 flex justify-between"><SectionHeading>{label} ({count})</SectionHeading><Link className="text-sm text-accent-text" href={`${base}/${path}?q=${encodeURIComponent(q)}`}>View all</Link></div>{table}</Card>)}</AppPage>;
}
