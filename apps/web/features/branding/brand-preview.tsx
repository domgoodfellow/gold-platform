'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { Button } from '@/components/controls/button';
import { TextInput } from '@/components/controls/inputs';
import { Card } from '@/components/surfaces/card';
import { cx } from '@/components/class-names';
import type { FontKey } from '@/lib/domain/branding/palette';
import { VisualScope } from '@/components/ui/visual-scope';
import type { OrganizationDesignDefaults } from '@/lib/design-system';
import { ApplicationPreview } from '@/features/appearance/appearance-editor';
import { PortalTemplatePreview } from '@/features/studio/portal/portal-template-preview';
import { DEFAULT_PORTAL_CONTENT, type PortalContent } from '@/lib/domain/portal/composition';
import { brandStyleProperties } from './brand-style';

type Scheme = 'light' | 'dark';
type Surface = 'app' | 'portal' | 'booking';
type Width = 'wide' | 'narrow';

/**
 * The draft, rendered with the same shared controls the application uses, inside a scope that
 * carries the same custom properties `BrandStyle` writes. Nothing here computes a colour: the
 * roles come from `brandStyleProperties`, which reads `brandPalette`, so what shows is what the
 * page will do.
 */
export function BrandPreview({
  accent,
  secondary = null,
  highlight = null,
  headingFont,
  bodyFont,
  logoUrl,
  name,
  appStyle = {},
}: {
  /** A valid, normalised accent, or null for the platform's own look. */
  accent: string | null;
  /** Optional palette roles; absent means derived from the primary (secondary) or the primary itself (highlight). */
  secondary?: string | null;
  highlight?: string | null;
  headingFont: FontKey;
  bodyFont: FontKey;
  logoUrl: string | null;
  name: string;
  /** How the business's own app looks; the pages its customers see never take it. */
  appStyle?: OrganizationDesignDefaults;
}) {
  const [scheme, setScheme] = useState<Scheme>('light');
  const [surface, setSurface] = useState<Surface>('app');
  const [width, setWidth] = useState<Width>('wide');

  const style = brandStyleProperties({ accent, secondary, highlight, headingFont, bodyFont }, scheme);

  const mark = <BrandMark logoUrl={logoUrl} name={name} />;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Segmented
          label="Preview surface"
          value={surface}
          onChange={setSurface}
          options={[
            ['app', 'App'],
            ['portal', 'Customer portal'],
            ['booking', 'Booking page'],
          ]}
        />
        <div className="flex flex-wrap gap-2">
          <Segmented
            label="Preview width"
            value={width}
            onChange={setWidth}
            options={[
              ['wide', 'Desktop'],
              ['narrow', 'Phone'],
            ]}
          />
          <Segmented
            label="Preview appearance"
            value={scheme}
            onChange={setScheme}
            options={[
              ['light', 'Light'],
              ['dark', 'Dark'],
            ]}
          />
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-secondary p-3 sm:p-4">
        <div
          data-brand
          data-appearance={scheme}
          data-testid="brand-preview"
          style={style}
          className={cx(
            'mx-auto w-full rounded-lg border border-border',
            width === 'narrow' ? 'max-w-[22rem]' : 'max-w-none',
          )}
        >
          {surface === 'app' ? <AppPicture name={name} mark={mark} style={appStyle} brand={style} scheme={scheme} /> : surface === 'portal' ? <PortalPicture name={name} mark={mark} /> : <BookingPicture name={name} mark={mark} roles />}
        </div>
      </div>
    </div>
  );
}

/** The business's logo, or its initial where it has none. */
export function BrandMark({ logoUrl, name }: { logoUrl: string | null; name: string }) {
  return logoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={logoUrl} alt="" className="h-7 w-7 shrink-0 rounded object-contain" />
  ) : (
    <span aria-hidden className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-foreground text-sm font-semibold text-background">
      {name.charAt(0).toUpperCase()}
    </span>
  );
}

/** The business's own app, in its style and its brand. The pictures below are drawn here and on Studio Home. */
export function AppPicture({ name, mark, style, brand, scheme }: { name: string; mark: ReactNode; style: OrganizationDesignDefaults; brand: CSSProperties; scheme?: Scheme }) {
  return (
    <VisualScope selection={{ ...style, appearance: scheme }} brand={brand} data-brand="" className="overflow-hidden rounded-[inherit]">
      <ApplicationPreview name={name} mark={mark} />
    </VisualScope>
  );
}

function PictureHeader({ name, mark }: { name: string; mark: ReactNode }) {
  return <div className="flex items-center gap-2 border-b border-border px-4 py-3">{mark}<span className="min-w-0 truncate text-sm font-medium">{name}</span></div>;
}

export function PortalPicture({ name, mark, content = DEFAULT_PORTAL_CONTENT }: { name: string; mark: ReactNode; content?: PortalContent }) {
  return <><PictureHeader name={name} mark={mark} /><PortalTemplatePreview content={content} /></>;
}

export function BookingPicture({ name, mark, roles = false }: { name: string; mark: ReactNode; /** Beside it, each brand colour as it is used. */ roles?: boolean }) {
  return (
    <>
      <PictureHeader name={name} mark={mark} />
      <div className="flex flex-col gap-4 p-4">
        <div>
          <h3 className="text-lg font-semibold">Book a visit</h3>
          <p className="text-sm text-muted">Choose a time that suits you.</p>
        </div>
        <Card>
          <p className="text-sm font-medium">Boiler service</p>
          <p className="mt-1 text-sm text-muted">Thursday 12 October</p>
          <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="Sample times">
            <Button type="button">10:00</Button><Button type="button" tone="secondary">11:30</Button><Button type="button" tone="secondary">14:00</Button>
          </div>
        </Card>
        {roles ? <PaletteRoles /> : null}
        <TextInput aria-label="Sample field" placeholder="A field, focus it to see the ring" />
        <p className="text-sm">
          Need to change it?{' '}
          <Button type="button" tone="text" size="tiny" className="h-auto p-0 align-baseline">
            Reschedule
          </Button>
        </p>
      </div>
    </>
  );
}

/**
 * Each brand role on its own fill with its computed readable foreground, then the role as it is used
 * against the page: primary and secondary as text (≥ 4.5:1); highlight only as a mark (≥ 3:1), since
 * it has no text role.
 */
function PaletteRoles() {
  const roles = [
    ['Primary', 'var(--accent)', 'var(--on-accent)', 'var(--accent-text)', 'text'],
    ['Secondary', 'var(--brand-secondary)', 'var(--on-brand-secondary)', 'var(--brand-secondary-text)', 'text'],
    ['Highlight', 'var(--brand-highlight)', 'var(--on-brand-highlight)', 'var(--brand-highlight-indicator)', 'mark'],
  ] as const;
  return (
    <ul aria-label="Palette roles" className="grid grid-cols-3 gap-2 text-xs">
      {roles.map(([label, fill, on, use, kind]) => (
        <li key={label} className="flex flex-col gap-1">
          <span className="rounded-md px-2 py-1.5 font-medium" style={{ background: fill, color: on }}>{label}</span>
          {kind === 'text'
            ? <span className="font-medium" style={{ color: use }}>{label} text</span>
            : <span className="flex items-center gap-1.5 text-muted"><span aria-hidden className="h-1 w-6 rounded-full" style={{ background: use }} />{label} mark</span>}
        </li>
      ))}
    </ul>
  );
}

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly (readonly [T, string])[];
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-lg border border-border p-0.5">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={value === key}
          onClick={() => onChange(key)}
          className={cx(
            'rounded-md px-2.5 py-1 text-xs font-medium',
            value === key ? 'bg-selected text-foreground' : 'text-muted hover:bg-hover',
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
