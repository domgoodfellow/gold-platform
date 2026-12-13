'use client';

import { useState, useSyncExternalStore, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { FormError } from '@/components/controls/form';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { AppearanceControls, sameAppearance } from '@/features/appearance/appearance-editor';
import { finishPersonalSetupAction } from '@/features/account/navigation-actions';
import { NavigationLayoutChoice } from '@/features/account/navigation-layout-choice';
import type { PersonalAppearancePreferences } from '@/lib/design-system';
import type { ShellSection } from '@/lib/navigation/shell';
import { ACCOUNT_DEFAULT_LAYOUTS, DEFAULT_NAVIGATION_PREFERENCE, isAccountDefaultLayout, type AccountDefaultLayout, type NavigationPreference, type SidebarRenderer } from '@/lib/navigation/layout-preference';

const STEPS = ['Navigation', 'Appearance'];
/** Closing the first-run setup without choosing puts it off for this tab only; it is offered again next session. */
const LATER_KEY = 'gildops.personal-setup.later';

const subscribeNever = () => () => {};
function readLater() {
  try {
    return window.sessionStorage.getItem(LATER_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The short personal setup: navigation layout, then appearance, drawn with the same controls and
 * written by the same actions as Settings › Appearance.
 *
 * - `first-run` opens by itself over whatever page the person arrived at, so the address they came
 *   for is kept. Use defaults saves nothing and is recorded, like Done, so it is not offered again
 *   in any session; closing it only puts it off for this tab.
 * - `replay` is opened from Settings. Cancelling keeps every saved choice.
 *
 * Only what the person changed is saved: accepting the defaults leaves the account's look exactly as
 * it was. A failed save keeps the dialog open with the selections as they were, for a retry.
 */
export function PersonalSetup({ mode, open: controlledOpen, onOpenChange, Navigation, sections, organizationId, navigation = DEFAULT_NAVIGATION_PREFERENCE, appearance }: {
  mode: 'first-run' | 'replay';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  Navigation?: SidebarRenderer;
  sections?: readonly ShellSection[];
  organizationId?: string | null;
  navigation?: NavigationPreference;
  appearance: PersonalAppearancePreferences;
}) {
  const router = useRouter();
  // The server renders the first-run setup closed; the browser opens it unless this tab put it off.
  const later = useSyncExternalStore(subscribeNever, readLater, () => true);
  const [dismissed, setDismissed] = useState(false);
  const open = mode === 'replay' ? Boolean(controlledOpen) : !later && !dismissed;
  // The setup saves an account default, so it offers only the layouts an account may save.
  const initialLayout: AccountDefaultLayout = navigation.accountDefault ?? (isAccountDefaultLayout(navigation.layout) ? navigation.layout : 'contextual');
  const [step, setStep] = useState(0);
  const [layout, setLayout] = useState<AccountDefaultLayout>(initialLayout);
  const [draft, setDraft] = useState<PersonalAppearancePreferences>(appearance);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  function close() {
    if (mode === 'replay') {
      onOpenChange?.(false);
      return;
    }
    try {
      window.sessionStorage.setItem(LATER_KEY, '1');
    } catch {
      /* storage unavailable: it closes for now and is offered again on the next load */
    }
    setDismissed(true);
  }

  function finish(outcome: 'completed' | 'skipped') {
    setError(undefined);
    start(async () => {
      const result = await finishPersonalSetupAction(outcome === 'skipped' ? { outcome } : {
        outcome,
        ...(layout !== initialLayout ? { navigation: layout } : {}),
        ...(!sameAppearance(draft, appearance) ? { appearance: draft } : {}),
      }).catch(() => ({ ok: false as const, error: 'Unable to save your setup. Your choices are kept; try again.' }));
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast.success(outcome === 'skipped' ? 'Using defaults' : 'Preferences saved');
      if (mode === 'replay') onOpenChange?.(false);
      else setDismissed(true);
      router.refresh();
    });
  }

  function change<K extends keyof PersonalAppearancePreferences>(key: K, value: PersonalAppearancePreferences[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError(undefined);
  }

  const last = step === STEPS.length - 1;
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !pending) close(); }}>
      <DialogContent data-personal-setup={mode} className="flex max-h-[min(90dvh,48rem)] w-[min(48rem,calc(100%-2rem))] flex-col gap-0 p-0">
        <StepHeader title="Personal setup" steps={STEPS} current={step} />
        <DialogBody>
          {step === 0 ? (
            <NavigationLayoutChoice legend="Navigation layout" value={layout} layouts={ACCOUNT_DEFAULT_LAYOUTS} onChange={(next) => { setLayout(next); setError(undefined); }} Navigation={Navigation} sections={sections} organizationId={organizationId} disabled={pending} />
          ) : (
            <fieldset disabled={pending} className="min-w-0">
              <legend className="sr-only">Appearance</legend>
              <AppearanceControls idPrefix="personal-setup" draft={draft} change={change} />
            </fieldset>
          )}
          {error ? <FormError className="mt-4">{error}</FormError> : null}
        </DialogBody>
        <DialogFooterBar>
          {last ? (
            <Button type="button" loading={pending} onClick={() => finish('completed')}>Done</Button>
          ) : (
            <Button type="button" disabled={pending} onClick={() => setStep(step + 1)}>Next</Button>
          )}
          {step > 0 ? <Button type="button" tone="secondary" disabled={pending} onClick={() => setStep(step - 1)}>Back</Button> : null}
          <span className="hidden flex-1 sm:block" />
          {mode === 'first-run' ? (
            <Button type="button" tone="text" disabled={pending} onClick={() => finish('skipped')}>Use defaults</Button>
          ) : (
            <Button type="button" tone="text" disabled={pending} onClick={close}>Cancel</Button>
          )}
        </DialogFooterBar>
      </DialogContent>
    </Dialog>
  );
}
