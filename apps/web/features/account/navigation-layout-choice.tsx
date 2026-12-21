'use client';

import { useId } from 'react';
import { RadioCard } from '@/components/controls/selectable-card';
import { NavigationSampleScope } from '@/components/navigation/navigation-sample';
import type { ShellSection } from '@/lib/navigation/shell';
import { ACCOUNT_DEFAULT_LAYOUTS, NAVIGATION_LAYOUT_LABELS, type NavigationLayout, type SidebarRenderer } from '@/lib/navigation/layout-preference';
import { hasWorkspaceSample, layoutSampleAddress, sampleShellSections, SAMPLE_ORGANIZATION_ID } from '@/lib/navigation/workspace-switcher';

/**
 * Choosing between navigation layouts. Each choice shows a sample drawn by the real sidebar
 * renderer at the same address, so both samples have the same workspace, labels and selected page and
 * differ only in arrangement: the person's own projection inside a business, a sample business with
 * every workspace outside one (personal Settings). The sample is the card's preview: a picture that
 * takes no focus, follows no link and prefetches nothing (`NavigationSampleScope`), while the radio is
 * the control. It is the real renderer rather than a schematic so it cannot drift from the navigation.
 */
export function NavigationLayoutChoice<Layout extends NavigationLayout = NavigationLayout>({ legend, value, onChange, Navigation, sections, organizationId, disabled = false, layouts = ACCOUNT_DEFAULT_LAYOUTS as unknown as readonly Layout[] }: {
  legend: string;
  value: Layout;
  onChange: (layout: Layout) => void;
  /** The layouts offered: by default those an account may save as its default. */
  layouts?: readonly Layout[];
  Navigation?: SidebarRenderer;
  sections?: readonly ShellSection[];
  organizationId?: string | null;
  disabled?: boolean;
}) {
  const name = useId();
  const own = sections && organizationId && hasWorkspaceSample(sections) ? { sections: [...sections], organizationId } : null;
  const source = own ?? { sections: sampleShellSections(), organizationId: SAMPLE_ORGANIZATION_ID };
  const address = layoutSampleAddress(source.sections);
  const sample = Navigation && address ? { Navigation, ...source, address } : null;
  return (
    <fieldset disabled={disabled} className="min-w-0">
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className={layouts.length > 2 ? 'grid gap-3 sm:grid-cols-2 xl:grid-cols-3' : 'grid gap-3 sm:grid-cols-2'}>
        {layouts.map((layout) => (
          <RadioCard key={layout} name={name} value={layout} checked={value === layout} onChange={() => onChange(layout)} label={NAVIGATION_LAYOUT_LABELS[layout]} data-layout-choice={layout}
            preview={sample ? (
              <div data-layout-sample={layout} className="group h-72 bg-sidebar text-sidebar-foreground" data-state="expanded" data-collapsible="">
                <NavigationSampleScope>
                  <sample.Navigation sections={sample.sections} organizationId={sample.organizationId} layout={layout} pathname={sample.address} label={`${NAVIGATION_LAYOUT_LABELS[layout]} sample`} />
                </NavigationSampleScope>
              </div>
            ) : undefined} />
        ))}
      </div>
    </fieldset>
  );
}
