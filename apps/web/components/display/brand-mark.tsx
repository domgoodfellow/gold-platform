import { useId, type ReactNode } from 'react';
import { cx } from '../class-names';

/**
 * One square/rounded identity tile — an uploaded image, a real vendor mark, a caller-supplied
 * icon on a coloured surface, or a monogram letter. Knows nothing about which vendor it is
 * drawing: the mapping from a connector or provider key to a mark, a colour or an icon is
 * feature-owned (`features/integrations/catalogue/connector-icon.tsx`,
 * `features/administration/providers/provider-icon.tsx`, `features/integrations/catalogue/connector-app-icons.tsx`).
 */

/**
 * A vendor mark names its gradients and clip paths with fixed ids, so two copies of one mark on a
 * page (a list of a vendor's resources, or a table and its cards) would share them, and every copy
 * would draw with the first one's, even where that first one is hidden. Each copy gets its own.
 */
export function scopeMarkIds(body: string, scope: string): string {
  const ids = new Set([...body.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]!));
  if (ids.size === 0) return body;
  const suffix = scope.replace(/[^A-Za-z0-9_-]/g, '');
  return body
    .replace(/(\sid=")([^"]+)"/g, (_match, start: string, id: string) => `${start}${id}-${suffix}"`)
    .replace(/url\(#([^)]+)\)/g, (whole, id: string) => (ids.has(id) ? `url(#${id}-${suffix})` : whole))
    .replace(/((?:xlink:)?href=")#([^"]+)"/g, (whole, start: string, id: string) => (ids.has(id) ? `${start}#${id}-${suffix}"` : whole));
}

const SIZES = {
  small: 'size-5 text-[10px]',
  default: 'size-8 text-sm',
  large: 'size-12 text-lg',
} as const;

export function BrandMark({
  label,
  size = 'default',
  background,
  foreground = '#ffffff',
  src,
  mark,
  icon,
  className,
}: {
  /** The accessible name, and — with no image, mark or icon — the monogram's letter. */
  label: string;
  size?: keyof typeof SIZES;
  /** A CSS colour for the fallback tile's surface. Ignored once `src` or `mark` is given. */
  background?: string;
  foreground?: string;
  /** An uploaded or curated image URL. Highest precedence — never hotlinked by a caller. */
  src?: string | null;
  /**
   * A real, multicolour vendor mark, as inline SVG markup — never fetched, never a hand-typed
   * literal here: every caller reads this from a checked-in generated registry
   * (`features/administration/brand/marks.generated.ts`). Second precedence, below an uploaded `src`:
   * a business's own uploaded logo for a connector always wins over a curated one.
   */
  mark?: { viewBox: string; body: string } | null;
  /** A small glyph shown instead of the monogram letter, on the same coloured surface. */
  icon?: ReactNode;
  className?: string;
}) {
  const scope = useId();
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={src} alt="" className={cx('shrink-0 rounded object-contain', SIZES[size], className)} />
    );
  }

  if (mark) {
    return (
      <svg
        role="img"
        aria-label={label}
        viewBox={mark.viewBox}
        className={cx('shrink-0', SIZES[size], className)}
        // The registry's own generated markup — never user input, never fetched at runtime.
        dangerouslySetInnerHTML={{ __html: scopeMarkIds(mark.body, scope) }}
      />
    );
  }

  return (
    <span
      role="img"
      aria-label={label}
      className={cx('flex shrink-0 items-center justify-center rounded font-semibold', SIZES[size], className)}
      style={{ background: background ?? 'var(--muted)', color: foreground }}
    >
      {icon ?? label.charAt(0).toUpperCase()}
    </span>
  );
}
