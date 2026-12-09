import { ViewNav } from '@/components/navigation/view-nav';
import { platformHref } from '@/lib/navigation/administration';

const VIEWS = [
  { key: 'products', label: 'Products', path: 'developer/products' },
  { key: 'modules', label: 'Modules', path: 'developer/products/modules' },
  { key: 'line-items', label: 'Legacy line items', path: 'developer/products/line-items' },
] as const;

/** The product registry's sibling views, one strip on each, so none is reached only from another's body. */
export function RegistryViews({ goldId, current }: { goldId: string; current: (typeof VIEWS)[number]['key'] }) {
  return <ViewNav label="Product registry views" current={current} views={VIEWS.map((view) => ({ key: view.key, label: view.label, href: platformHref(goldId, view.path) }))} />;
}
