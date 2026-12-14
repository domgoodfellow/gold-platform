import Link from 'next/link';
import { Card } from '@/components/surfaces/card';
import { cx, FOCUS_RING } from '@/components/class-names';
import type { TemplateOwner } from '@/lib/application/library/template-owners';

/**
 * Library → Templates: where each kind of template this person may open is kept. Templates stay
 * owned by their workspace (`docs/product.md` → Library), so Library lists and links; it copies,
 * edits and grants nothing.
 */
export function TemplateOwners({ owners }: { owners: TemplateOwner[] }) {
  return (
    <Card as="ul" aria-label="Templates" className="divide-y divide-border py-0">
      {owners.map((entry) => (
        <li key={entry.key} data-template-owner={entry.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 text-sm">
          <Link href={entry.href} className={cx('font-medium hover:underline', FOCUS_RING)}>{entry.label}</Link>
          <span className="text-xs text-muted">{entry.owner}</span>
        </li>
      ))}
    </Card>
  );
}
