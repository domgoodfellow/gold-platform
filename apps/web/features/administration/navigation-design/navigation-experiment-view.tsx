'use client';

import { OrgNav } from '@/features/shell/org-shell';
import { NavigationExperiment } from '@/features/administration/navigation-design/navigation-experiment';
import type { NavigationLayout } from '@/lib/navigation/layout-preference';

/** The route hands the experiment the shell's own renderer, so the preview is the sidebar itself. */
export function NavigationExperimentView({ organizationId, applied }: { organizationId: string; applied: NavigationLayout }) {
  return <NavigationExperiment Navigation={OrgNav} organizationId={organizationId} applied={applied} />;
}
