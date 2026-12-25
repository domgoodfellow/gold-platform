import { Fragment } from 'react';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import Link from 'next/link';
import { Mail, Phone } from 'lucide-react';
import { FOCUS_RING, cx } from '@/components/class-names';
import { LEGAL_LINKS, type MarketingFrameContent } from '@/lib/marketing/navigation';

/** The grid for each number of link columns beside the name; written out so each class exists. */
const GRID = ['', 'md:grid-cols-[1.6fr_repeat(1,1fr)]', 'md:grid-cols-[1.6fr_repeat(2,1fr)]', 'md:grid-cols-[1.6fr_repeat(3,1fr)]', 'md:grid-cols-[1.6fr_repeat(4,1fr)]'];

const LINK = cx('rounded text-sm opacity-70 transition-opacity hover:opacity-100', FOCUS_RING);

/**
 * GOLD's own footer. The contact channels come from GOLD's public profile and are omitted when
 * unset — nothing here invents an address a business has not given.
 */
export function MarketingFooter({
  name,
  tagline,
  contactEmail,
  contactPhone,
  columns,
}: {
  name: string;
  tagline: string;
  contactEmail: string | null;
  contactPhone: string | null;
  columns: MarketingFrameContent['footer']['columns'];
}) {
  return (
    <footer className="mt-16 bg-foreground text-background">
      <div className="marketing-footer-inner marketing-measure mx-auto w-full px-6 py-12 sm:px-8 sm:py-14">
        <div className={cx('grid gap-10 sm:grid-cols-2', GRID[columns.length], 'md:gap-8')}>
          <div className="flex flex-col gap-4">
            <span className="text-2xl font-semibold tracking-tight">{name}</span>
            <p className="max-w-xs text-sm leading-relaxed opacity-70">{tagline}</p>
            {contactEmail || contactPhone ? (
              <ul className="flex flex-col gap-2 text-sm">
                {contactEmail ? (
                  <li>
                    <a href={`mailto:${contactEmail}`} className={cx('inline-flex items-center gap-2', LINK)}>
                      <Mail aria-hidden size={14} />{contactEmail}
                    </a>
                  </li>
                ) : null}
                {contactPhone ? (
                  <li>
                    <a href={`tel:${contactPhone.replace(/[^\d+]/g, '')}`} className={cx('inline-flex items-center gap-2', LINK)}>
                      <Phone aria-hidden size={14} />{formatPhoneForDisplay(contactPhone)}
                    </a>
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>

          {columns.map((column, index) => (
            <nav key={index} aria-label={column.heading}>
              <h2 className="mb-4 font-mono text-xs uppercase tracking-[0.18em] opacity-50">{column.heading}</h2>
              <ul className="flex flex-col gap-3">
                {column.links.map((link, position) => (
                  <li key={position}>
                    <Link href={link.href} className={LINK}>{link.label}</Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        <div className="mt-12 flex flex-col-reverse items-start justify-between gap-3 border-t border-background/15 pt-6 text-xs opacity-70 sm:flex-row sm:items-center">
          <span>© {new Date().getFullYear()} {name}</span>
          <span className="flex items-center gap-2">
            {/* The legal pages stay reachable whatever the columns hold. */}
            {LEGAL_LINKS.map((link, index) => (
              <Fragment key={link.href}>
                {index ? <span aria-hidden>·</span> : null}
                <Link href={link.href} className="hover:underline">{link.label}</Link>
              </Fragment>
            ))}
          </span>
        </div>
      </div>
    </footer>
  );
}
