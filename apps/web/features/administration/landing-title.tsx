'use client';

import { useNavigationLayout } from '@/features/shell/org-shell';
import { PLATFORM_DESTINATIONS } from '@/lib/navigation/administration';
import { CONTINUOUS_ADMINISTRATION_LANDING } from '@/lib/navigation/continuous-layout';

const LANDING = PLATFORM_DESTINATIONS.find((destination) => destination.key === 'overview')?.label ?? 'Dashboard';

/** Administration's landing heading, which the breadcrumb repeats: the same name the sidebar gives it in this layout. */
export function AdministrationLandingTitle() {
  return <>{useNavigationLayout() === 'continuous' ? CONTINUOUS_ADMINISTRATION_LANDING : LANDING}</>;
}
