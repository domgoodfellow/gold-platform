import type { ReactNode } from 'react';
import type { PublicWebsiteSnapshot, SiteFrame, ThemeRole } from '@/lib/domain/public-site/schema';
import { BrandStyle } from '@/features/branding/brand-style';
import { MarketingShell } from '@/components/marketing/marketing-shell';
import { LightingController } from '@/features/visual-composition/lighting-controller';
import { CompositionMotion } from '@/features/visual-composition/motion-controller';
import { MendedSurface } from '@/features/visual-composition/mended-surface';
import { PLATFORM_NAME } from '@/lib/brand';
import { foregroundOn, organizationPalette } from '@/lib/domain/branding/palette';

/**
 * GildOps' marketing frame — brand, header, footer and, on a page of its own, the one light and the
 * motion controller — for
 * every place the marketing site is drawn: the live `(gildops-site)` layout, a private revision
 * preview, the Studio thumbnail and the Studio canvas. One component, so those cannot drift.
 *
 * `standalone` is the frame owning a whole browser window: it fills the viewport height and runs
 * the `LightingController` and `CompositionMotion`, which follow that window's scroll. Inside a
 * preview frame it does none of these: the frame is exactly as tall as its content, and the static light from the stylesheet
 * applies, as it does without JavaScript.
 */
export function MarketingFrame({ brand, profile, logoUrl, frame = null, standalone = true, surface = true, children }: {
  brand: PublicWebsiteSnapshot['brand'];
  profile: Pick<PublicWebsiteSnapshot['profile'], 'tagline' | 'contactEmail' | 'contactPhone'>;
  logoUrl: string | null;
  /** What the website changed in its header, footer and colours. */
  frame?: SiteFrame | null;
  standalone?: boolean;
  /** Off where many pages are drawn small at once: the mended look then keeps its stylesheet's stone. */
  surface?: boolean;
  children: ReactNode;
}) {
  return (
    <div data-brand>
      <BrandStyle brand={brand} />
      <MarketingTheme theme={frame?.look === 'mended' ? { gold: frame.theme?.gold } : frame?.theme} />
      <MarketingShell
        name={PLATFORM_NAME}
        logoUrl={logoUrl}
        tagline={profile.tagline ?? null}
        contactEmail={profile.contactEmail}
        contactPhone={profile.contactPhone}
        fillViewport={standalone}
        frame={frame}
        backdrop={surface && frame?.look === 'mended' ? <MendedSurface gold={frame.theme?.gold} /> : undefined}
      >
        {children}
        {standalone ? <><LightingController /><CompositionMotion /></> : null}
      </MarketingShell>
    </div>
  );
}

const HEX = /^#[0-9a-f]{6}$/;
const share = (colour: string, percent: number) => `color-mix(in srgb, ${colour} ${percent}%, transparent)`;

/** The palette roles (`globals.css`) each chosen colour sets, with the ones that follow from it. */
const ROLES: Record<ThemeRole, (colour: string) => Record<string, string>> = {
  page: (colour) => ({ '--background': colour }),
  text: (colour) => ({ '--foreground': colour, '--border': share(colour, 16), '--ring': share(colour, 45) }),
  panel: (colour) => ({ '--surface': colour }),
  band: (colour) => ({ '--secondary': colour }),
  quiet: (colour) => ({ '--muted': colour }),
  detail: (colour) => ({ '--subtle': colour }),
};

/** The stylesheet for the colours a revision changed; every other one stays the stylesheet's own. */
export function marketingThemeCss(theme: SiteFrame['theme']): string {
  if (!theme) return '';
  const scope = '[data-marketing-site][data-marketing-site]';
  const rule = (selector: string, roles: Record<string, string>) => {
    const body = Object.entries(roles).map(([name, value]) => `${name}:${value};`).join('');
    return body ? `${selector}{${body}}` : '';
  };
  // Stored colours are validated on the way in and out; a value that is not a colour draws nothing.
  const safe = (colour: string | undefined) => (colour && HEX.test(colour) ? colour : null);
  const scheme = (roles: Partial<Record<ThemeRole, string>> | undefined) => Object.assign({}, ...Object.entries(roles ?? {}).map(([role, colour]) => (safe(colour) ? ROLES[role as ThemeRole](colour) : {}))) as Record<string, string>;
  const gold = safe(theme.gold);
  const metal = gold ? organizationPalette({ primary: gold }).primary : null;
  const light = {
    ...scheme(theme.light),
    ...(gold && metal ? {
      '--accent': gold, '--on-accent': metal.on, '--accent-text': metal.textLight, '--accent-indicator': metal.indicatorLight,
      '--marketing-gold': gold, '--marketing-gold-reflection': `color-mix(in srgb, ${gold}, #ffffff 55%)`, '--marketing-gold-shadow': `color-mix(in srgb, ${gold}, #000000 38%)`,
    } : {}),
  };
  const dark = { ...scheme(theme.dark), ...(metal ? { '--on-accent': metal.on, '--accent-text': metal.textDark, '--accent-indicator': metal.indicatorDark } : {}) };
  const footer = safe(theme.footer);
  const closing = safe(theme.closing);
  const darkRule = rule(scope, dark);
  return [
    rule(scope, light),
    darkRule ? `@media (prefers-color-scheme:dark){${darkRule}}` : '',
    footer ? `${rule(scope, { '--marketing-dark': footer })}${rule(`${scope} > footer`, { color: foregroundOn(footer), '--focus-color': foregroundOn(footer) })}` : '',
    closing ? closingCss(`${scope} [data-marketing-section='cta']`, closing) : '',
  ].join('');
}

/** The closing band's three pieces from one colour: the main one, and two a little lighter. */
function closingCss(band: string, colour: string): string {
  const ink = foregroundOn(colour);
  const piece = (material: string, lift: number) =>
    `${band} [data-material='${material}']{--surface-top:color-mix(in srgb, ${colour}, #ffffff ${lift + 10}%);--surface-bottom:color-mix(in srgb, ${colour}, #ffffff ${lift}%);--surface-ink:${ink};--surface-muted:${share(ink, 80)};}`;
  return `${piece('charcoal', 0)}${piece('graphite', 8)}${piece('cobalt', 18)}${band} .ms-closing .ms-closing-action{background:${ink};color:${foregroundOn(ink)};}`;
}

/** The colours a revision changed, for every page in the frame. Nothing when it changed none. */
export function MarketingTheme({ theme }: { theme: SiteFrame['theme'] }) {
  const css = marketingThemeCss(theme);
  return css ? <style>{css}</style> : null;
}
