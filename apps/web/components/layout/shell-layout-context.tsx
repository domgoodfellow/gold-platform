'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { SidebarPreferences } from '@/components/ui/sidebar-preferences';

/**
 * The server-read sidebar preferences, and the account's preference scope (`accountPreferenceScope`):
 * the one-way digest that keeps this person's browser-held panel widths apart from another
 * account's in the same browser. No scope (an unidentified shell) means widths are not remembered.
 */
export type ShellLayout = SidebarPreferences & { preferenceScope?: string | null };

const ShellLayoutContext = createContext<ShellLayout>({ open: true, viewport: 'desktop' });

/** Carries the server-read sidebar preferences (`readShellLayout`) down to `AppShell`. */
export function ShellLayoutProvider({ value, children }: { value: ShellLayout; children: ReactNode }) {
  return <ShellLayoutContext.Provider value={value}>{children}</ShellLayoutContext.Provider>;
}

export function useShellLayout() {
  return useContext(ShellLayoutContext);
}
