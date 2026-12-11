'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { saveNavigationAction } from '@/features/account/navigation-actions';
import { NAVIGATION_LAYOUT_LABELS, isNavigationLayout, type NavigationPreference } from '@/lib/navigation/layout-preference';

const FOLLOW_DEFAULT = 'default';

/**
 * The account menu's in-place layout choice: this browser's layout for this account, the same
 * setting as Settings › Appearance › Navigation. Changing it redraws the sidebar where the person is,
 * so the address, the open record and the selected page stay as they were.
 */
export function LayoutMenuItems({ navigation }: { navigation: NavigationPreference }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <>
      <DropdownMenuLabel>Layout in this browser</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={navigation.browserOverride ?? FOLLOW_DEFAULT}
        onValueChange={(next) => start(async () => {
          const result = await saveNavigationAction({ browserOverride: isNavigationLayout(next) ? next : null })
            .catch(() => ({ ok: false as const, error: 'Unable to change the layout. Try again.' }));
          if (!result.ok) {
            toast.error(result.error);
            return;
          }
          toast.success(`${NAVIGATION_LAYOUT_LABELS[result.preference.layout]} in this browser`);
          router.refresh();
        })}
      >
        <DropdownMenuRadioItem value={FOLLOW_DEFAULT} disabled={pending} onSelect={(event) => event.preventDefault()}>Use my default</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="contextual" disabled={pending} onSelect={(event) => event.preventDefault()}>{NAVIGATION_LAYOUT_LABELS.contextual}</DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="unified" disabled={pending} onSelect={(event) => event.preventDefault()}>{NAVIGATION_LAYOUT_LABELS.unified}</DropdownMenuRadioItem>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
    </>
  );
}
