'use client';

import { createContext, useCallback, useContext, useId, useMemo, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Tags } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { cx } from '@/components/class-names';
import { Button, type ButtonSize } from '@/components/controls/button';
import { PanelMenu } from '@/components/controls/panel-menu';
import { FormError, FormField } from '@/components/controls/form';
import { SelectField } from '@/components/controls/select-field';
import { DialogBody, DialogFooterBar, StepHeader } from '@/components/panels/dialog-layout';
import { GuardedDialog, useGuardedDialogClose } from '@/components/panels/guarded-dialog';
import type { ContactDirectoryQuery } from '@/lib/application/crm/contact-directory';
import type { ConfigureItem } from '@/lib/navigation/workspaces';
import { CONTACT_LIFECYCLES, LEAD_TEMPERATURES, classificationLabel } from '@/lib/domain/customers/classification';
import { classifyContactsAction } from './contact-actions';
import { AddToListMenu } from '@/features/communications/voice/add-to-list-menu';

type Selection = { selected: ReadonlySet<string>; set: (ids: readonly string[], on: boolean) => void; clear: () => void };
const SelectionContext = createContext<Selection | null>(null);

/**
 * Which contacts on the shown page are ticked, for Mark as and Add to. A selection belongs to the rows on
 * screen: when the page, search or filters change, ticks for rows no longer shown are dropped, so
 * an action never reaches someone the person cannot see.
 */
export function ContactSelection({ pageIds, children }: { pageIds: readonly string[]; children: ReactNode }) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const pageKey = pageIds.join(',');
  const [shownKey, setShownKey] = useState(pageKey);
  // Adjusted while rendering (not in an effect) when the shown rows change, so no stale tick is ever drawn.
  if (shownKey !== pageKey) {
    setShownKey(pageKey);
    const shown = new Set(pageIds);
    setSelected(new Set([...selected].filter(id => shown.has(id))));
  }
  const set = useCallback((ids: readonly string[], on: boolean) => setSelected(current => {
    const next = new Set(current);
    for (const id of ids) { if (on) next.add(id); else next.delete(id); }
    return next;
  }), []);
  const clear = useCallback(() => setSelected(new Set()), []);
  const value = useMemo(() => ({ selected, set, clear }), [selected, set, clear]);
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

function useSelection(): Selection {
  const selection = useContext(SelectionContext);
  if (!selection) throw new Error('Contact selection controls must sit inside ContactSelection.');
  return selection;
}

export function SelectContact({ id, name }: { id: string; name: string }) {
  const { selected, set } = useSelection();
  return <Checkbox aria-label={`Select ${name}`} checked={selected.has(id)} onCheckedChange={value => set([id], value === true)} />;
}

/** Ticks or clears every row of one table (the page, or one company group). `labelled` adds visible text, for cards. */
export function SelectAllContacts({ ids, labelled = false }: { ids: readonly string[]; labelled?: boolean }) {
  const { selected, set } = useSelection();
  const id = useId();
  const count = ids.filter(contact => selected.has(contact)).length;
  const state = count === 0 ? false : count === ids.length ? true : 'indeterminate';
  const box = <Checkbox id={id} aria-label="Select all shown" checked={state} onCheckedChange={() => set(ids, state !== true)} />;
  return labelled ? <span className="inline-flex items-center gap-2">{box}<label htmlFor={id} className="text-sm">Select all</label></span> : box;
}

type ClassifyTarget = { customerIds: string[] } | { view: ContactDirectoryQuery };
const people = (count: number) => `${count.toLocaleString('en-CA')} ${count === 1 ? 'contact' : 'contacts'}`;

/** Mark as…: one lifecycle or temperature for the ticked contacts, or for everyone in the current view. */
export function ClassifyContacts({ organizationId, target, count, size, onDone, open: controlled, onOpenChange }: { organizationId: string; target: ClassifyTarget; count: number; size?: ButtonSize; onDone?: () => void; /** Opened by a row of a panel's own menu: the dialog alone, with no button here. */ open?: boolean; onOpenChange?: (open: boolean) => void }) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const setOpen = onOpenChange ?? setOwn;
  return <>
    {controlled === undefined ? <Button type="button" tone="secondary" size={size} onClick={() => setOpen(true)}><Tags aria-hidden /> Mark as…</Button> : null}
    <GuardedDialog open={open} onOpenChange={setOpen} size="compact" discardDescription="No contact has been changed yet.">
      {open ? <ConfirmClassify organizationId={organizationId} target={target} count={count} onDone={() => { setOpen(false); onDone?.(); }} /> : null}
    </GuardedDialog>
  </>;
}

function ConfirmClassify({ organizationId, target, count, onDone }: { organizationId: string; target: ClassifyTarget; count: number; onDone: () => void }) {
  const id = useId();
  const router = useRouter();
  const close = useGuardedDialogClose();
  const [lifecycle, setLifecycle] = useState('');
  const [temperature, setTemperature] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const save = () => startTransition(async () => {
    setError(null);
    const result = await classifyContactsAction(organizationId, target, { lifecycle, temperature });
    if (result.error) { setError(result.error); return; }
    toast.success(result.changed ? `Changed ${people(result.changed)}.` : 'Nothing to change: they were already marked so.');
    onDone();
    router.refresh();
  });
  const keep = { value: '', label: 'Leave as is' };
  return <>
    <StepHeader title={`Mark ${people(count)}`} description={'view' in target ? 'Everyone in the current search and filters, on every page.' : undefined} />
    <DialogBody>
      <div className="space-y-4">
        <FormField id={`${id}-lifecycle`} label="Lifecycle">{field => <SelectField {...field} value={lifecycle} onValueChange={setLifecycle} options={[keep, ...CONTACT_LIFECYCLES.map(value => ({ value, label: classificationLabel(value) }))]} />}</FormField>
        <FormField id={`${id}-temperature`} label="Lead temperature">{field => <SelectField {...field} value={temperature} onValueChange={setTemperature} options={[keep, ...LEAD_TEMPERATURES.map(value => ({ value, label: classificationLabel(value) }))]} />}</FormField>
        <FormError>{error}</FormError>
      </div>
    </DialogBody>
    <DialogFooterBar>
      <Button type="button" disabled={pending || (!lifecycle && !temperature)} onClick={save}>{pending ? 'Saving…' : 'Save'}</Button>
      <Button type="button" tone="secondary" onClick={close}>Cancel</Button>
    </DialogFooterBar>
  </>;
}

/** Shown while anything is ticked: how many, what can be done with them, and Clear. */
export function ContactSelectionBar({ organizationId, mayClassify = false, mayAddToList = true, className = 'mb-3' }: { organizationId: string; mayClassify?: boolean; mayAddToList?: boolean; className?: string }) {
  const { selected, clear } = useSelection();
  const customerIds = useMemo(() => [...selected], [selected]);
  if (!selected.size) return null;
  return <div role="region" aria-label="Selected contacts" className={cx('flex flex-wrap items-center gap-2', className)}>
    <span className="text-sm font-medium tabular-nums">{selected.size} selected</span>
    {mayClassify ? <ClassifyContacts organizationId={organizationId} target={{ customerIds }} count={customerIds.length} size="small" onDone={clear} /> : null}
    {mayAddToList ? <AddToListMenu organizationId={organizationId} target={{ customerIds }} size="small" onAdded={clear} /> : null}
    <Button type="button" tone="text" size="small" onClick={clear}>Clear</Button>
  </div>;
}

/**
 * The Contacts panel's ⋯. Mark as and Add to call list act on everyone the current search and filters
 * match, so each names how many; the ticked rows have their own bar.
 */
export function ContactsPanelMenu({ organizationId, view, count, mayClassify, mayAddToList, links, modes, settings }: {
  organizationId: string; view: ContactDirectoryQuery; count: number; mayClassify: boolean; mayAddToList: boolean;
  links: { key: string; label: string; href: string }[]; modes: ('activity' | 'insights')[]; settings: ConfigureItem[];
}) {
  const [open, setOpen] = useState<'classify' | 'list' | null>(null);
  const change = (next: boolean) => { if (!next) setOpen(null); };
  return <>
    <PanelMenu label="More for Contacts" links={links} modes={modes} settings={settings}>
      {mayClassify ? <DropdownMenuItem onSelect={() => setOpen('classify')}>Mark {people(count)} as…</DropdownMenuItem> : null}
      {mayAddToList ? <DropdownMenuItem onSelect={() => setOpen('list')}>Add {people(count)} to call list…</DropdownMenuItem> : null}
    </PanelMenu>
    {mayClassify ? <ClassifyContacts organizationId={organizationId} target={{ view }} count={count} open={open === 'classify'} onOpenChange={change} /> : null}
    {mayAddToList ? <AddToListMenu organizationId={organizationId} target={{ view }} open={open === 'list'} onOpenChange={change} onAdded={() => setOpen(null)} /> : null}
  </>;
}
