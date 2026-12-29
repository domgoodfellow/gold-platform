import type { CSSProperties } from 'react';

export type VisualPreset = 'minimal' | 'layered' | 'expressive';
export type Appearance = 'system' | 'light' | 'dark';
export type Density = 'compact' | 'comfortable';
export type Shape = 'square' | 'rounded' | 'soft';
export type MotionPreference = 'system' | 'reduced';
export type SurfaceVariant = 'default' | 'quiet' | 'outlined' | 'elevated' | 'accent';

/** Closed, trusted values only. No tenant CSS, semantic status or brand overrides. */
/**
 * Minimal: clean surfaces, light borders, no elevation, neutral selection.
 * Layered: clear surface hierarchy, moderate elevation, a faint brand tint on selection.
 * Expressive: larger shapes, stronger depth and a restrained selection tint.
 * `control` is the depth a button takes: none in Minimal, a hairline lift in Layered, a soft lift in Expressive.
 * Density, shape and motion stay independent overrides; no preset adds animation of its own.
 */
export const VISUAL_PRESETS = {
  minimal: { label: 'Minimal', radius: '0.375rem', elevation: 'none', overlay: '0 4px 16px rgb(0 0 0 / .12)', duration: '100ms', feedback: '0%', border: '55%', selected: '0%', control: 'none' },
  layered: { label: 'Layered', radius: '0.625rem', elevation: '0 2px 6px rgb(0 0 0 / .08), 0 12px 24px rgb(0 0 0 / .04)', overlay: '0 8px 32px rgb(0 0 0 / .18)', duration: '160ms', feedback: '4%', border: '100%', selected: '4%', control: '0 1px 2px rgb(0 0 0 / .08)' },
  expressive: { label: 'Expressive', radius: '1rem', elevation: '0 6px 16px rgb(0 0 0 / .12), 0 22px 44px rgb(0 0 0 / .10)', overlay: '0 12px 40px rgb(0 0 0 / .24)', duration: '220ms', feedback: '10%', border: '100%', selected: '8%', control: '0 1px 2px rgb(0 0 0 / .10), 0 4px 10px rgb(0 0 0 / .10)' },
} as const;

/** Optional application canvas backgrounds; the business's choice, never part of a preset or publication. */
export const BACKGROUND_TREATMENTS = ['none', 'gradient', 'grid', 'ambient3d'] as const;
export type BackgroundTreatment = (typeof BACKGROUND_TREATMENTS)[number];

export type DesignSelection = {
  /** Absence retains the established appearance. */
  preset?: VisualPreset;
  density?: Density;
  shape?: Shape;
  motion?: MotionPreference;
};
/** What an app is drawn with once the business's look and the person's display choices are put together. */
export type ResolvedAppearance = DesignSelection & { appearance?: Appearance; background?: BackgroundTreatment };
/** What is a person's own (Settings › Display): comfort, never the business's look (ADR-081). */
export type PersonalAppearancePreferences = Pick<ResolvedAppearance, 'appearance' | 'density' | 'motion'>;
/** The one look of a business's app (`app_style_settings`, Studio › App & brand). A member may change only its density. */
export type OrganizationDesignDefaults = Omit<DesignSelection, 'motion'> & { background?: BackgroundTreatment };
/** Future Studio-owned, publication-snapshotted website design. Never shell configuration. */
export type StudioWebsiteDesignOverrides = DesignSelection & {
  appearance?: Exclude<Appearance, 'system'>;
  sections?: Readonly<Record<string, DesignSelection>>;
};

export function resolveDesignSelection(organization: OrganizationDesignDefaults = {}, personal: PersonalAppearancePreferences = {}): ResolvedAppearance {
  return Object.fromEntries(Object.entries({ ...organization, ...Object.fromEntries(Object.entries(personal).filter(([, value]) => value !== undefined)) }));
}

/** Runtime admission protects callers that deserialize future configuration. */
export function designProperties(selection: DesignSelection): CSSProperties {
  const values: Record<string, string> = {};
  if (selection.preset && Object.hasOwn(VISUAL_PRESETS, selection.preset)) {
    const preset = VISUAL_PRESETS[selection.preset];
    Object.assign(values, {
      '--visual-radius': preset.radius, '--visual-elevation': preset.elevation,
      '--visual-overlay-shadow': preset.overlay, '--motion-fast': preset.duration,
      '--motion-normal': preset.duration, '--visual-accent-mix': preset.feedback,
      '--visual-border-strength': preset.border, '--visual-selected-mix': preset.selected,
      '--visual-control-elevation': preset.control,
    });
  }
  const shapes = { square: '0.25rem', rounded: '0.625rem', soft: '1rem' };
  if (selection.shape && Object.hasOwn(shapes, selection.shape)) values['--visual-radius'] = shapes[selection.shape];
  if (selection.density === 'compact' || selection.density === 'comfortable') {
    values['--control-height'] = selection.density === 'compact' ? '2rem' : '2.75rem';
    values['--visual-spacing'] = selection.density === 'compact' ? '0.75rem' : '1rem';
    values['--page-gap'] = selection.density === 'compact' ? '0.75rem' : '1.5rem';
  }
  return values as CSSProperties;
}

export const surfaceVariants: Record<SurfaceVariant, string> = {
  default: '',
  quiet: 'bg-secondary ring-0 border-transparent shadow-none',
  outlined: 'bg-transparent border border-border ring-0 shadow-none',
  elevated: 'bg-surface shadow-[var(--visual-elevation)]',
  accent: 'border border-accent/30 bg-[var(--surface-accent)] ring-0',
};
