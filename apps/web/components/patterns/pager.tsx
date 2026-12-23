import { Button, ButtonLink } from '@/components/controls/button';
import { pageWindow } from '@/lib/route/pagination';
import { cx } from '@/components/class-names';

const count = new Intl.NumberFormat('en');

/**
 * A collection's page controls: which rows are showing out of how many, and Previous and Next.
 * Presentation only. The rows and the exact total come from the collection's domain query, and each
 * address from `hrefFor` (usually `pageHref`, which keeps every other parameter), so a page is a
 * real link: it survives a refresh, can be shared, and Back returns to it.
 *
 * Inside a dialog, where a page is not an address, `onPage` replaces `hrefFor`: Previous and Next
 * are buttons that ask the caller for that page, with everything else the same.
 *
 * The range shows whenever there is anything to count, so "1–3 of 3" is still said on a single
 * page. The two buttons appear only when there is more than one page; on the first and last page
 * the one that leads nowhere stays in place, disabled, so the other does not move.
 */
export function Pager({
  label,
  page,
  pageSize,
  total,
  hrefFor,
  onPage,
  busy,
  className,
}: {
  /** Names the navigation landmark, e.g. "Sources pages". */
  label: string;
  page: number;
  pageSize: number;
  /** Every matching row across all pages, as the query counted it. */
  total: number;
  className?: string;
} & (
  | { hrefFor: (page: number) => string; onPage?: never; busy?: never }
  /** In place of addresses: called with the page asked for. `busy` holds both controls while one loads. */
  | { onPage: (page: number) => void; busy?: boolean; hrefFor?: never }
)) {
  const at = pageWindow({ page, pageSize, total });
  if (at.total === 0) return null;

  const range = (
    <p className="text-sm tabular-nums text-muted">
      <span className="font-medium text-foreground">
        {count.format(at.first)}–{count.format(at.last)}
      </span>{' '}
      of {count.format(at.total)}
    </p>
  );

  if (at.pageCount === 1) return <div className={cx('flex items-center', className)}>{range}</div>;

  return (
    <nav aria-label={label} className={cx('flex flex-wrap items-center justify-between gap-3', className)}>
      {range}
      <div className="flex items-center gap-2">
        {onPage ? (
          <>
            <Button type="button" tone="secondary" size="small" disabled={!at.hasPrevious || busy} onClick={() => onPage(at.page - 1)}>
              Previous
            </Button>
            <Button type="button" tone="secondary" size="small" disabled={!at.hasNext || busy} onClick={() => onPage(at.page + 1)}>
              Next
            </Button>
          </>
        ) : at.hasPrevious ? (
          <ButtonLink tone="secondary" size="small" href={hrefFor!(at.page - 1)} rel="prev">
            Previous
          </ButtonLink>
        ) : (
          <Button type="button" tone="secondary" size="small" disabled>
            Previous
          </Button>
        )}
        {onPage ? null : at.hasNext ? (
          <ButtonLink tone="secondary" size="small" href={hrefFor!(at.page + 1)} rel="next">
            Next
          </ButtonLink>
        ) : (
          <Button type="button" tone="secondary" size="small" disabled>
            Next
          </Button>
        )}
      </div>
    </nav>
  );
}
