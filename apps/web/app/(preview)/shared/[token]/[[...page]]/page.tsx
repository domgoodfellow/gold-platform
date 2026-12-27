import Link from 'next/link';
import { notFound } from 'next/navigation';
import { cx } from '@/components/class-names';
import { ExperienceView } from '@/features/public-site/experience-view';
import { ShareAnswer } from '@/features/public-site/share-answer';
import { pageHref } from '@/features/public-site/site-view';
import { liveParts } from '@/features/marketing-site/served-page';
import { getDb } from '@/lib/db/server';
import { logoUrl } from '@/lib/domain/branding/brand';
import { pageForSlug } from '@/lib/domain/public-site/paths';
import { sharedSite } from '@/lib/domain/public-site/public-site';

export const dynamic = 'force-dynamic';

/**
 * One version of a website, for somebody a private link was sent to (`shared_public_site`). The
 * token is the credential: it opens this version and nothing else, with no account and no session,
 * until it is turned off or runs out. Those, and a token that never existed, are one answer. Forms
 * are drawn and send nothing, as in Studio's own preview.
 */
export default async function SharedWebsite({ params }: PageProps<'/shared/[token]/[[...page]]'>) {
  const { token, page: segments } = await params;
  if (segments && segments.length > 1) notFound();
  const db = await getDb();
  const shared = await sharedSite(db, token);
  if (!shared) notFound();
  const { site } = shared;
  const page = pageForSlug(site.pages, segments?.[0] ?? null);
  if (!page) notFound();
  const linkBase = `/shared/${token}`;
  const marketing = shared.experience === 'gildops_marketing';
  return (
    <>
      <ExperienceView
        experience={shared.experience} site={site} page={page} linkBase={linkBase} standalone
        logoSrc={site.brand.logoPath ? logoUrl(db, site.brand.logoPath) : null}
        context={{ mode: 'preview', forms: site.forms, live: marketing && !page.isHome ? await liveParts(page, { preview: true }) : undefined }}
        banner={(
          <div data-preview-banner className="border-b border-border bg-surface px-4 py-2 text-center text-sm text-foreground">
            <strong>Private preview</strong>{` from ${shared.from}, version ${site.revisionNumber}`}
            {site.pages.length > 1 ? (
              <nav aria-label="Pages in this version" className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted">
                {site.pages.map((entry) => (
                  <Link key={entry.id} href={pageHref(entry, linkBase)} aria-current={entry.id === page.id ? 'page' : undefined} className={cx('underline-offset-4 hover:underline aria-[current=page]:font-semibold aria-[current=page]:text-foreground')}>{entry.name}</Link>
                ))}
              </nav>
            ) : null}
          </div>
        )}
      />
      <ShareAnswer token={token} revisionId={site.revisionId} recipient={shared.recipient} response={shared.response} respondedName={shared.respondedName} note={shared.note} />
    </>
  );
}
