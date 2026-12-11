'use client';

import { useId } from 'react';
import { Check } from 'lucide-react';
import { cx, FOCUS_RING_WITHIN } from '@/components/class-names';
import type { ShellSection } from '@/lib/navigation/shell';
import { NAVIGATION_LAYOUTS, NAVIGATION_LAYOUT_LABELS, type NavigationLayout, type SidebarRenderer } from '@/lib/navigation/layout-preference';
import { hasWorkspaceSample, layoutSampleAddress, sampleShellSections, SAMPLE_ORGANIZATION_ID } from '@/lib/navigation/workspace-switcher';

/**
 * Choosing between the two navigation layouts. Each choice shows a sample drawn by the real sidebar
 * renderer at the same address, so both samples have the same workspace, labels and selected page and
 * differ only in arrangement: the person's own projection inside a business, a sample business with
 * every workspace outside one (personal Settings). The sample is a picture: it
 * takes no focus and follows no link, and the radio is the control.
 */
export function NavigationLayoutChoice({ legend, value, onChange, Navigation, sections, organizationId, disabled = false }: {
  legend: string;
  value: NavigationLayout;
  onChange: (layout: NavigationLayout) => void;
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
      <div className="grid gap-3 sm:grid-cols-2">
        {NAVIGATION_LAYOUTS.map((layout) => {
          const selected = value === layout;
          return (
            <label key={layout} data-slot="selectable-card" data-layout-choice={layout} className={cx(
              'flex min-w-0 cursor-pointer flex-col gap-2 rounded-lg border p-2 text-sm',
              FOCUS_RING_WITHIN,
              'has-disabled:cursor-not-allowed has-disabled:opacity-60',
              selected ? 'border-foreground bg-selected' : 'border-border hover:bg-hover',
            )}>
              <input type="radio" name={name} value={layout} checked={selected} onChange={() => onChange(layout)} aria-labelledby={`${name}-${layout}`} className="sr-only" />
              <span className="flex min-h-7 items-center justify-between gap-2 px-1 font-medium">
                <span id={`${name}-${layout}`} className="min-w-0">{NAVIGATION_LAYOUT_LABELS[layout]}</span>
                {selected ? <Check aria-hidden className="size-4 shrink-0" /> : null}
              </span>
              {sample ? (
                // `inert` and `aria-hidden`: the sample is never focused, announced or followed; the radio above names the choice.
                <div inert aria-hidden data-layout-sample={layout} className="pointer-events-none h-72 overflow-hidden rounded-md border border-sidebar-border">
                  <div className="group h-full bg-sidebar text-sidebar-foreground" data-state="expanded" data-collapsible="">
                    <sample.Navigation sections={sample.sections} organizationId={sample.organizationId} layout={layout} pathname={sample.address} label={`${NAVIGATION_LAYOUT_LABELS[layout]} sample`} />
                  </div>
                </div>
              ) : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
