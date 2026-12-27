'use client';

import { createContext, useContext, useState, type ComponentProps, type CSSProperties } from 'react';
import { designProperties, type PersonalAppearancePreferences } from '@/lib/design-system';

const PortalContainer = createContext<HTMLElement | null>(null);
const AppearanceContext = createContext<PersonalAppearancePreferences>({});
export function useVisualPortalContainer() { return useContext(PortalContainer); }
export function useVisualAppearance() { return useContext(AppearanceContext); }

/** Keeps nested overlays within an existing modal or visual boundary without reparenting content. */
export function VisualPortalScope({ container, children }: { container: HTMLElement | null; children: React.ReactNode }) {
  return <PortalContainer.Provider value={container}>{children}</PortalContainer.Provider>;
}

/** Opt-in boundary; portal children inherit the same tokens and forced color scheme. */
export function VisualScope({ selection, brand, children, ...props }: Omit<ComponentProps<'div'>, 'style'> & { selection: PersonalAppearancePreferences; /** A brand that is not saved yet, for a preview (`brandStyleProperties`). */ brand?: CSSProperties }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  // The governed layer (corners, depth, type size) follows a preset or shape. Density alone changes spacing only.
  const active = Boolean(selection.preset || selection.shape);
  return <AppearanceContext.Provider value={selection}><PortalContainer.Provider value={container}>
    <div {...props} ref={setContainer} data-visual-scope="" data-visual-system={active ? '' : undefined}
      data-appearance={selection.appearance === 'light' || selection.appearance === 'dark' ? selection.appearance : undefined}
      data-visual-preset={selection.preset} data-density={selection.density} data-motion={selection.motion}
      data-background={selection.background && selection.background !== 'none' ? selection.background : undefined}
      style={brand ? { ...designProperties(selection), ...brand } : designProperties(selection)}>{children}</div>
  </PortalContainer.Provider></AppearanceContext.Provider>;
}
