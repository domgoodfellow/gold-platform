import type { ReactNode } from 'react';
import { VisualScope } from '@/components/ui/visual-scope';
import { Toaster } from '@/components/ui/sonner';
import { getAppearance } from '@/lib/domain/identity/appearance';
import { getDb } from '@/lib/db/server';
import type { Brand } from '@/lib/domain/branding/brand';
import { resolveDesignSelection, type OrganizationDesignDefaults, type PersonalAppearancePreferences } from '@/lib/design-system';
import { BrandStyle } from '@/features/branding/brand-style';

/**
 * Server-owned selection, read under this account's JWT. No draft or browser persistence. A caller
 * that already read the account's preferences passes `selection` so they are read once per request.
 */
export async function AccountAppearance({ children, brand, defaults, selection }: { children: ReactNode; brand?: Brand; /** Where the business's app starts, for whatever this account left alone. */ defaults?: OrganizationDesignDefaults; selection?: PersonalAppearancePreferences }) {
  const resolved = resolveDesignSelection(defaults, selection ?? await getAppearance(await getDb()));
  return <VisualScope selection={resolved} data-account-appearance data-brand={brand ? '' : undefined} className="min-h-full">
    {brand && <BrandStyle brand={brand} />}
    {children}<Toaster />
  </VisualScope>;
}
