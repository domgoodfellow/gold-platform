'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, TextArea, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { useUnsavedChanges } from '@/components/controls/use-unsaved-changes';
import { Badge } from '@/components/display/data';
import { TableCell, TableHeaderCell, TableScroll } from '@/components/display/table';
import { Pager } from '@/components/patterns/pager';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableHeader, TableRow } from '@/components/ui/table';
import type { PriceBookItem } from '@/lib/domain/pricing/price-book';
import { emptyPricingDraft, STRATEGIES, type PricingDraft } from '@/lib/domain/pricing/planning';
import {
  draftInputs, draftMatchesRevision, itemsForRevision, reviewedFigures, revisionDraft, revisionMoney,
  type CatalogRefreshPreview, type PricingScenarioRevision, type PricingScenarioSummary, type RevisionComparison,
} from '@/lib/domain/pricing/scenarios';
import {
  archiveScenarioAction, compareScenariosAction, duplicateScenarioAction, listScenariosAction, openScenarioAction, previewCatalogRefreshAction,
  renameScenarioAction, restoreRevisionAction, saveScenarioAction, scenarioHistoryAction, type HistoryRow, type OpenedScenario,
} from './scenario-actions';
import { ProductPricing } from './product-pricing';

/**
 * Product pricing with saved scenarios (ADR-073). The editor is Product pricing itself; for a member
 * with `cost.read` this adds the scenario it belongs to: its name, the revision open, whether what is
 * on screen is saved, one primary action (Save) and a menu for New, Revert changes, Open, History,
 * Compare, Rename, Duplicate, Refresh catalog price, Archive and Restore. A member without
 * `cost.read` gets the scratch calculator alone and is sent nothing saved.
 *
 * Saving writes a new immutable revision whose figures the database computes and checks against
 * the ones on screen; restoring copies a past revision forward. Nothing on screen is discarded
 * without asking: opening another scenario or revision, starting a new one and reverting each ask
 * first while there are unsaved changes. Comparing never touches the draft. While a revision is
 * open its catalog comparison reads as it was saved. Nothing here changes a catalog price, a quote,
 * a subscription, a plan or an invoice. The address names the scenario and revision open.
 */

type Props = {
  organizationId: string;
  currency: string | null;
  items: PriceBookItem[];
  /** `cost.read`: saved scenarios may be read at all. Without it, the scratch calculator only. */
  mayRead: boolean;
  /** `price.manage` with `cost.read`: scenarios may be saved and changed. */
  mayManage: boolean;
  initial: OpenedScenario | null;
};

type DialogKind = 'save' | 'open' | 'rename' | 'duplicate' | 'history' | 'compare' | 'refresh' | 'archive' | 'restore' | 'discard';
type Discard = { title: string; description?: string; confirm: string; run: () => Promise<string | null | void> | void };

const shortDate = (iso: string) => new Date(iso).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
const strategyLabel = (revision: PricingScenarioRevision) => STRATEGIES.find((strategy) => strategy.key === revision.selected)!.label;
const newRequest = () => crypto.randomUUID();
const DISCARD_NOTE = 'Unsaved changes on screen are discarded.';

/** Where focus goes when a dialog closes: the control that opened it, the scenario menu. */
const ReturnFocus = createContext<(event: Event) => void>(() => {});
function ScenarioDialog({ className, children, onClose }: { className?: string; children: ReactNode; onClose: () => void }) {
  const returnFocus = useContext(ReturnFocus);
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className={className} onCloseAutoFocus={returnFocus}>{children}</DialogContent>
    </Dialog>
  );
}

export function PricingScenarioWorkspace(props: Props) {
  if (!props.mayRead) return <ProductPricing currency={props.currency} items={props.items} />;
  return <SavedScenarios {...props} />;
}

function SavedScenarios({ organizationId, currency, items, mayManage, initial }: Props) {
  const [opened, setOpened] = useState<OpenedScenario | null>(initial);
  const [draft, setDraft] = useState<PricingDraft>(() => (initial ? revisionDraft(initial.revision) : emptyPricingDraft(currency ?? '')));
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<number | null>(null);
  const [discard, setDiscard] = useState<Discard | null>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useMemo(() => (event: Event) => { event.preventDefault(); menuTrigger.current?.focus(); }, []);
  // One request per dialog opening: pressing Save twice, or a retried request, saves once.
  const [requestId, setRequestId] = useState(newRequest);
  const open = (kind: DialogKind) => { setRequestId(newRequest()); setDialog(kind); };

  const empty = emptyPricingDraft(currency ?? '');
  const dirty = opened ? !draftMatchesRevision(draft, opened.revision) : JSON.stringify(draft) !== JSON.stringify(empty);
  useUnsavedChanges(dirty);

  const scenario = opened?.scenario ?? null;
  const revision = opened?.revision ?? null;
  const archived = scenario?.lifecycle === 'archived';
  const past = Boolean(scenario && revision && revision.revision !== scenario.currentRevision);
  // While a revision is open its catalog item reads as that revision saved it.
  const editorItems = useMemo(() => itemsForRevision(items, revision), [items, revision]);
  const item = editorItems.find((candidate) => candidate.id === draft.catalogId);
  const unit = revision?.pricedUnit ?? item?.unit ?? undefined;

  // The address names what is open, so a reload or a shared link opens the same scenario and
  // revision. Back or Forward between Planning's views restores an older address; it is put right
  // again, so the address never names a scenario other than the one on screen.
  useEffect(() => {
    const sync = () => {
      const url = new URL(window.location.href);
      if (scenario && revision) {
        url.searchParams.set('scenario', scenario.id);
        if (revision.revision === scenario.currentRevision) url.searchParams.delete('revision');
        else url.searchParams.set('revision', String(revision.revision));
      } else {
        url.searchParams.delete('scenario');
        url.searchParams.delete('revision');
      }
      if (url.href !== window.location.href) window.history.replaceState(window.history.state, '', url);
    };
    sync();
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  }, [scenario, revision]);

  const show = (next: OpenedScenario) => {
    setOpened(next);
    setDraft(revisionDraft(next.revision));
  };
  const close = () => setDialog(null);
  /** Runs `run` at once when nothing is unsaved; otherwise asks first, naming what happens. */
  const guarded = (ask: Omit<Discard, 'run'>, run: Discard['run']) => {
    if (!dirty) { void run(); return; }
    setDiscard({ ...ask, run });
    setDialog('discard');
  };
  const openRevision = async (scenarioId: string, number?: number) => {
    const result = await openScenarioAction({ organizationId, scenarioId, revision: number });
    if (!result.ok) return result.error;
    show(result); close();
    return null;
  };
  const reset = () => { setOpened(null); setDraft(emptyPricingDraft(currency ?? '')); close(); };

  const unarchive = async () => {
    if (!scenario) return;
    const result = await archiveScenarioAction({ organizationId, scenarioId: scenario.id, archived: false });
    if (!result.ok) { toast.error(result.error); return; }
    setOpened((previous) => (previous ? { ...previous, scenario: result.scenario } : previous));
    toast.success(`${result.scenario.name} restored`);
  };

  const status = dirty ? <Badge tone="warning">Not saved</Badge> : opened ? <Badge tone="success">Saved</Badge> : null;
  const toolbarEnd = (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="min-w-0 max-w-64 truncate text-sm font-medium" data-testid="scenario-name">{scenario?.name ?? 'New scenario'}</span>
      {revision ? <Badge data-testid="scenario-revision">{`Revision ${revision.revision}`}</Badge> : null}
      {past ? <Badge tone="warning">{`Revision ${scenario!.currentRevision} is current`}</Badge> : null}
      {archived ? <Badge>Archived</Badge> : null}
      {status}
      {mayManage && !archived ? <Button size="small" onClick={() => open('save')} disabled={Boolean(opened) && !dirty}>Save</Button> : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={menuTrigger} tone="secondary" size="small" aria-label="Scenario actions"><MoreHorizontal aria-hidden /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem onSelect={() => guarded({ title: 'Start a new scenario?', description: DISCARD_NOTE, confirm: 'Discard and start new' }, reset)}>New scenario</DropdownMenuItem>
          {opened && dirty ? (
            <DropdownMenuItem onSelect={() => guarded({ title: `Revert to revision ${opened.revision.revision}?`, description: `${DISCARD_NOTE} Nothing is saved.`, confirm: 'Revert changes' },
              () => { setDraft(revisionDraft(opened.revision)); close(); toast.success(`Reverted to revision ${opened.revision.revision}`); })}>Revert changes</DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => open('open')}>Open…</DropdownMenuItem>
          {scenario ? <DropdownMenuItem onSelect={() => open('history')}>History…</DropdownMenuItem> : null}
          <DropdownMenuItem onSelect={() => open('compare')}>Compare…</DropdownMenuItem>
          {scenario && mayManage ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => open('rename')}>Rename…</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => open('duplicate')}>Duplicate…</DropdownMenuItem>
              {revision?.catalog && !archived && !dirty ? <DropdownMenuItem onSelect={() => open('refresh')}>Refresh catalog price…</DropdownMenuItem> : null}
              {archived
                ? <DropdownMenuItem onSelect={() => void unarchive()}>Restore scenario</DropdownMenuItem>
                : <DropdownMenuItem onSelect={() => open('archive')}>Archive…</DropdownMenuItem>}
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  return (
    <ReturnFocus.Provider value={returnFocus}>
      <ProductPricing currency={currency} items={editorItems} unit={unit} draft={draft} onDraftChange={setDraft} dirty={dirty} toolbarEnd={toolbarEnd} />

      {dialog === 'save' ? <SaveDialog organizationId={organizationId} opened={opened} draft={draft} items={editorItems} unit={unit ?? ''} requestId={requestId} onClose={close}
        onSaved={(next) => { show(next); close(); toast.success(next.revision.revision === 1 ? `Saved ${next.scenario.name}` : `Saved revision ${next.revision.revision}`); }}
        onOpenCurrent={(current) => guarded({ title: `Open revision ${current}?`, description: DISCARD_NOTE, confirm: `Discard and open revision ${current}` }, () => openRevision(opened!.scenario.id, current))} /> : null}
      {dialog === 'discard' && discard ? (
        <Confirm title={discard.title} description={discard.description ?? DISCARD_NOTE} confirm={discard.confirm} tone="danger" onClose={close} onConfirm={async () => discard.run()} />
      ) : null}
      {dialog === 'open' ? <OpenDialog organizationId={organizationId} onClose={close} onOpen={async (row) => {
        if (dirty) { guarded({ title: `Open ${row.name}?`, description: DISCARD_NOTE, confirm: `Discard and open` }, () => openRevision(row.id)); return null; }
        return openRevision(row.id);
      }} /> : null}
      {dialog === 'history' && scenario && revision ? <HistoryDialog organizationId={organizationId} scenario={scenario} openRevision={revision.revision}
        mayRestore={mayManage && !archived} onClose={close}
        onOpen={async (number) => {
          if (dirty) { guarded({ title: `Open revision ${number}?`, description: DISCARD_NOTE, confirm: `Discard and open revision ${number}` }, () => openRevision(scenario.id, number)); return null; }
          return openRevision(scenario.id, number);
        }}
        onRestore={(number) => { setRestoreTarget(number); open('restore'); }} /> : null}
      {dialog === 'restore' && scenario && restoreTarget !== null ? (
        <Confirm title={`Restore revision ${restoreTarget}?`}
          description={`Its inputs and catalog evidence are saved again as revision ${scenario.currentRevision + 1}. No revision is changed.${dirty ? ` ${DISCARD_NOTE}` : ''}`}
          confirm={`Restore as revision ${scenario.currentRevision + 1}`} onClose={close}
          onConfirm={async () => {
            const result = await restoreRevisionAction({ organizationId, scenarioId: scenario.id, revision: restoreTarget, expectedRevision: scenario.currentRevision, requestId });
            if (!result.ok) return result.error;
            show(result); close(); toast.success(`Restored revision ${restoreTarget} as revision ${result.revision.revision}`);
            return null;
          }} />
      ) : null}
      {dialog === 'compare' ? <CompareDialog organizationId={organizationId} opened={opened} onClose={close} /> : null}
      {dialog === 'rename' && scenario ? <RenameDialog organizationId={organizationId} scenario={scenario} onClose={close}
        onRenamed={(next) => { setOpened((previous) => (previous ? { ...previous, scenario: next } : previous)); close(); toast.success('Scenario renamed'); }} /> : null}
      {dialog === 'duplicate' && scenario && revision ? <DuplicateDialog organizationId={organizationId} scenario={scenario} revision={revision} dirty={dirty} requestId={requestId} onClose={close}
        onDuplicated={(next) => { show(next); close(); toast.success(`Duplicated as ${next.scenario.name}`); }} /> : null}
      {dialog === 'refresh' && scenario && revision?.catalog ? <RefreshDialog organizationId={organizationId} scenario={scenario} revision={revision} requestId={requestId} onClose={close}
        onSaved={(next) => { show(next); close(); toast.success(`Saved revision ${next.revision.revision} with the current catalog price`); }} /> : null}
      {dialog === 'archive' && scenario ? (
        <Confirm title={`Archive ${scenario.name}?`} description="It leaves the open list. Every revision is kept, and it can be restored." confirm="Archive" onClose={close}
          onConfirm={async () => {
            const result = await archiveScenarioAction({ organizationId, scenarioId: scenario.id, archived: true });
            if (!result.ok) return result.error;
            setOpened((previous) => (previous ? { ...previous, scenario: result.scenario } : previous)); close(); toast.success(`${scenario.name} archived`);
            return null;
          }} />
      ) : null}
    </ReturnFocus.Provider>
  );
}

/** A confirmation whose action may refuse; the refusal stays in the dialog beside the action. */
function Confirm({ title, description, confirm, tone = 'primary', onClose, onConfirm }: {
  title: string; description: string; confirm: string; tone?: 'primary' | 'danger'; onClose: () => void; onConfirm: () => Promise<string | null | void>;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <ScenarioDialog onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <DialogFooter>
        <Button tone="secondary" onClick={onClose}>Cancel</Button>
        <Button tone={tone} disabled={pending} onClick={() => start(async () => setError((await onConfirm()) ?? null))}>{confirm}</Button>
      </DialogFooter>
    </ScenarioDialog>
  );
}

function SaveDialog({ organizationId, opened, draft, items, unit, requestId, onClose, onSaved, onOpenCurrent }: {
  organizationId: string; opened: OpenedScenario | null; draft: PricingDraft; items: PriceBookItem[]; unit: string; requestId: string;
  onClose: () => void; onSaved: (next: OpenedScenario) => void; onOpenCurrent: (current: number) => void;
}) {
  const [name, setName] = useState('');
  const [pricedUnit, setPricedUnit] = useState(unit);
  const [rationale, setRationale] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const item = items.find((candidate) => candidate.id === draft.catalogId);
  const ready = draftInputs(draft);
  const reviewed = reviewedFigures(draft, item);
  const reason = !ready.ok ? ready.reason : draft.catalogId && !item ? 'The catalog item compared here is no longer sold. Compare with another item, or none.' : !reviewed ? 'Enter all three target margins before saving.' : null;
  const next = opened ? opened.scenario.currentRevision + 1 : 1;
  // A comparison kept from the revision the edit started from stays as that revision saved it.
  const catalogFromRevision = opened && draft.catalogId && draft.catalogId === opened.revision.catalog?.itemId ? opened.revision.revision : null;

  const save = () => start(async () => {
    if (!reviewed) return;
    setError(null);
    const result = await saveScenarioAction({
      organizationId, scenarioId: opened?.scenario.id ?? null, expectedRevision: opened?.scenario.currentRevision ?? null, requestId,
      name: opened ? null : name, pricedUnit: opened ? opened.revision.pricedUnit : pricedUnit, draft, rationale: rationale || null, reviewed, catalogFromRevision,
    });
    if (result.ok) { onSaved(result); return; }
    setError(result.error);
    if (result.code === 'pricing_scenarios.conflict') setConflict(result.currentRevision ?? null);
  });

  return (
    <ScenarioDialog onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{opened ? `Save revision ${next}` : 'Save scenario'}</DialogTitle>
        {opened && opened.revision.revision !== opened.scenario.currentRevision
          ? <DialogDescription>{`Started from revision ${opened.revision.revision}. Saves after revision ${opened.scenario.currentRevision}.`}</DialogDescription>
          : null}
      </DialogHeader>
      <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); if (!reason) save(); }}>
        {!opened ? (
          <>
            <div className="grid gap-1">
              <FieldLabel htmlFor="scenario-name">Name</FieldLabel>
              <TextInput id="scenario-name" value={name} maxLength={120} autoComplete="off" onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="grid gap-1">
              <FieldLabel htmlFor="scenario-unit">Priced unit</FieldLabel>
              <TextInput id="scenario-unit" value={pricedUnit} maxLength={40} autoComplete="off" placeholder="setup" onChange={(event) => setPricedUnit(event.target.value)} />
            </div>
          </>
        ) : null}
        <div className="grid gap-1">
          <FieldLabel htmlFor="scenario-rationale">{opened ? 'What changed' : 'Rationale'}</FieldLabel>
          <TextArea id="scenario-rationale" value={rationale} rows={2} maxLength={2000} size="small" onChange={(event) => setRationale(event.target.value)} />
        </div>
        {reason ? <ErrorText>{reason}</ErrorText> : null}
        {error ? <ErrorText>{error}</ErrorText> : null}
        <DialogFooter>
          {conflict !== null ? <Button type="button" tone="secondary" onClick={() => onOpenCurrent(conflict)}>{`Open revision ${conflict}`}</Button> : null}
          <Button type="button" tone="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending || Boolean(reason) || (!opened && (!name.trim() || !pricedUnit.trim())) || conflict !== null}>{opened ? 'Save revision' : 'Save scenario'}</Button>
        </DialogFooter>
      </form>
    </ScenarioDialog>
  );
}

export type ScenarioListState = { q: string; archived: boolean; page: number };
type ListState = ScenarioListState;
type ScenarioPage = { rows: PricingScenarioSummary[]; total: number; page: number; pageSize: number };

/**
 * Saved scenarios a page at a time, most recently updated first, searched by name across every
 * scenario this member may read. Its search, filter and page are the caller's, so they survive
 * moving away and back. `onChoose` answers with a refusal to show, or null.
 */
export function ScenarioList({ organizationId, state, onState, onChoose, label }: {
  organizationId: string; state: ListState; onState: (next: ListState) => void; onChoose: (row: PricingScenarioSummary) => Promise<string | null>; label: string;
}) {
  const [list, setList] = useState<ScenarioPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  // What was last answered for; while it differs from what is asked, the list is loading.
  const asked = JSON.stringify([state.q, state.archived, state.page]);
  const [answered, setAnswered] = useState<string | null>(null);
  const loading = answered !== asked;
  const [pending, start] = useTransition();

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void listScenariosAction({ organizationId, q: state.q, archived: state.archived, page: state.page }).then((result) => {
        if (!current) return;
        setAnswered(asked);
        if (result.ok) { setList(result); setError(null); } else setError(result.error);
      });
    }, state.q ? 200 : 0);
    return () => { current = false; window.clearTimeout(timer); };
  }, [organizationId, state.q, state.archived, state.page, asked]);

  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid min-w-0 flex-1 gap-1">
          <FieldLabel htmlFor={`${label}-search`}>Search</FieldLabel>
          <TextInput id={`${label}-search`} type="search" value={state.q} autoComplete="off" onChange={(event) => onState({ ...state, q: event.target.value, page: 1 })} />
        </div>
        <div className="grid w-40 gap-1">
          <FieldLabel htmlFor={`${label}-lifecycle`}>Show</FieldLabel>
          <SelectField id={`${label}-lifecycle`} value={state.archived ? 'archived' : 'active'} onValueChange={(value) => onState({ ...state, archived: value === 'archived', page: 1 })}
            options={[{ value: 'active', label: 'Active' }, { value: 'archived', label: 'Archived' }]} />
        </div>
      </div>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <TableScroll>
        <Table aria-label="Pricing scenarios" aria-busy={loading}>
          <TableHeader>
            <TableRow>
              <TableHeaderCell>Scenario</TableHeaderCell>
              <TableHeaderCell>Unit</TableHeaderCell>
              <TableHeaderCell numeric>Revision</TableHeaderCell>
              <TableHeaderCell>Updated</TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {list?.rows.length ? list.rows.map((row) => (
              <TableRow key={row.id}>
                <TableHeaderCell scope="row">
                  <Button type="button" tone="text" size="small" className="h-auto whitespace-normal p-0 text-left" disabled={pending}
                    onClick={() => start(async () => setError(await onChoose(row)))}>{row.name}</Button>
                </TableHeaderCell>
                <TableCell>{row.pricedUnit}</TableCell>
                <TableCell numeric>{row.currentRevision}</TableCell>
                <TableCell>{shortDate(row.updatedAt)}</TableCell>
              </TableRow>
            )) : (
              <TableRow><TableCell colSpan={4} className="py-6 text-center text-muted">{list ? (state.q.trim() ? 'No scenario matches.' : state.archived ? 'No archived scenarios.' : 'No saved scenarios yet.') : 'Loading…'}</TableCell></TableRow>
            )}
          </TableBody>
        </Table>
      </TableScroll>
      {list ? <Pager label={`${label} pages`} page={list.page} pageSize={list.pageSize} total={list.total} busy={loading} onPage={(page) => onState({ ...state, page })} /> : null}
    </div>
  );
}

/** One scenario's revisions a page at a time, newest first; what each row offers is the caller's. */
function RevisionList({ organizationId, scenario, page, onPage, selected, actions, label }: {
  organizationId: string; scenario: Pick<PricingScenarioSummary, 'id' | 'currentRevision'>; page: number; onPage: (page: number) => void;
  selected?: number; actions: (row: HistoryRow) => ReactNode; label: string;
}) {
  const [history, setHistory] = useState<{ rows: HistoryRow[]; total: number; page: number; pageSize: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = `${scenario.id}:${page}`;
  const [answered, setAnswered] = useState<string | null>(null);
  const loading = answered !== asked;
  useEffect(() => {
    let current = true;
    void scenarioHistoryAction({ organizationId, scenarioId: scenario.id, page }).then((result) => {
      if (!current) return;
      setAnswered(asked);
      if (result.ok) { setHistory(result); setError(null); } else setError(result.error);
    });
    return () => { current = false; };
  }, [organizationId, scenario.id, page, asked]);
  return (
    <div className="grid min-w-0 gap-3">
      {error ? <ErrorText>{error}</ErrorText> : null}
      <TableScroll>
        <Table aria-label="Revisions" aria-busy={loading}>
          <TableHeader>
            <TableRow>
              <TableHeaderCell numeric>Revision</TableHeaderCell>
              <TableHeaderCell>Saved</TableHeaderCell>
              <TableHeaderCell>By</TableHeaderCell>
              <TableHeaderCell>Strategy</TableHeaderCell>
              <TableHeaderCell numeric>Price</TableHeaderCell>
              <TableHeaderCell>Note</TableHeaderCell>
              <TableHeaderCell><span className="sr-only">Actions</span></TableHeaderCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(history?.rows ?? []).map((row) => (
              <TableRow key={row.revision} data-state={row.revision === selected ? 'selected' : undefined}>
                <TableHeaderCell scope="row" numeric>{row.revision === scenario.currentRevision ? `${row.revision} · current` : row.revision}</TableHeaderCell>
                <TableCell>{shortDate(row.createdAt)}</TableCell>
                <TableCell>{row.author}</TableCell>
                <TableCell>{strategyLabel(row)}</TableCell>
                <TableCell numeric>{revisionMoney(row.results.strategies[row.selected].priceMinor, row.currency, row.currencyDigits)}</TableCell>
                <TableCell className="max-w-56">{[row.restoredFrom ? `Restored from revision ${row.restoredFrom}` : null, row.rationale].filter(Boolean).join(' · ') || '—'}</TableCell>
                <TableCell><div className="flex justify-end gap-2">{actions(row)}</div></TableCell>
              </TableRow>
            ))}
            {history === null && !error ? <TableRow><TableCell colSpan={7} className="py-6 text-center text-muted">Loading…</TableCell></TableRow> : null}
          </TableBody>
        </Table>
      </TableScroll>
      {history ? <Pager label={`${label} pages`} page={history.page} pageSize={history.pageSize} total={history.total} busy={loading} onPage={onPage} /> : null}
    </div>
  );
}

function OpenDialog({ organizationId, onClose, onOpen }: { organizationId: string; onClose: () => void; onOpen: (row: PricingScenarioSummary) => Promise<string | null> }) {
  const [state, setState] = useState<ListState>({ q: '', archived: false, page: 1 });
  return (
    <ScenarioDialog className="w-[min(44rem,calc(100%-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto" onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Open scenario</DialogTitle>
      </DialogHeader>
      <ScenarioList organizationId={organizationId} state={state} onState={setState} onChoose={onOpen} label="Scenarios" />
    </ScenarioDialog>
  );
}

function HistoryDialog({ organizationId, scenario, openRevision, mayRestore, onClose, onOpen, onRestore }: {
  organizationId: string; scenario: PricingScenarioSummary; openRevision: number; mayRestore: boolean;
  onClose: () => void; onOpen: (revision: number) => Promise<string | null>; onRestore: (revision: number) => void;
}) {
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <ScenarioDialog className="w-[min(52rem,calc(100%-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto" onClose={onClose}>
      <DialogHeader>
        <DialogTitle>{`History of ${scenario.name}`}</DialogTitle>
      </DialogHeader>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <RevisionList organizationId={organizationId} scenario={scenario} page={page} onPage={setPage} selected={openRevision} label="Revisions"
        actions={(row) => (
          <>
            {row.revision !== openRevision ? <Button tone="secondary" size="small" disabled={pending} onClick={() => start(async () => setError(await onOpen(row.revision)))} aria-label={`Open revision ${row.revision}`}>Open</Button> : null}
            {mayRestore && row.revision !== scenario.currentRevision ? <Button tone="secondary" size="small" onClick={() => onRestore(row.revision)} aria-label={`Restore revision ${row.revision}`}>Restore</Button> : null}
          </>
        )} />
    </ScenarioDialog>
  );
}

type Picked = { scenarioId: string; name: string; revision: number };
const pickKey = (pick: Pick<Picked, 'scenarioId' | 'revision'>) => `${pick.scenarioId}:${pick.revision}`;

/**
 * Two or three exact revisions side by side. Starts from the open revision and the one before it;
 * any other is found by searching or paging every scenario this member may read, most recently
 * updated first, then choosing one of its revisions. Choices survive searching and paging. The
 * draft on screen is never touched, so closing returns to it as it was.
 */
function CompareDialog({ organizationId, opened, onClose }: { organizationId: string; opened: OpenedScenario | null; onClose: () => void }) {
  const [picks, setPicks] = useState<Picked[]>(() => {
    if (!opened) return [];
    const { scenario, revision } = opened;
    const own = (number: number) => ({ scenarioId: scenario.id, name: scenario.name, revision: number });
    return revision.revision > 1 ? [own(revision.revision - 1), own(revision.revision)] : [own(revision.revision)];
  });
  const [list, setList] = useState<ListState>({ q: '', archived: false, page: 1 });
  const [browsing, setBrowsing] = useState<{ scenario: PricingScenarioSummary; page: number } | null>(null);
  const [result, setResult] = useState<{ comparison: RevisionComparison; labels: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const chosen = new Set(picks.map(pickKey));

  const change = (next: Picked[]) => { setPicks(next); setResult(null); setError(null); };
  const compare = () => start(async () => {
    const response = await compareScenariosAction({ organizationId, picks: picks.map(({ scenarioId, revision }) => ({ scenarioId, revision })) });
    if (response.ok) { setResult(response); setError(null); } else { setError(response.error); setResult(null); }
  });

  return (
    <ScenarioDialog className="w-[min(56rem,calc(100%-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto" onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Compare</DialogTitle>
      </DialogHeader>
      <ol className="m-0 grid list-none gap-2 p-0" aria-label="Revisions to compare">
        {picks.map((pick) => (
          <li key={pickKey(pick)} className="flex min-w-0 items-center justify-between gap-2 text-sm">
            <span className="min-w-0 break-words">{`${pick.name} · Revision ${pick.revision}`}</span>
            <Button type="button" tone="secondary" size="small" onClick={() => change(picks.filter((entry) => pickKey(entry) !== pickKey(pick)))}
              aria-label={`Remove ${pick.name} revision ${pick.revision}`}>Remove</Button>
          </li>
        ))}
      </ol>
      {picks.length < 3 ? (
        browsing ? (
          <div className="grid min-w-0 gap-2">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-words text-sm font-medium">{browsing.scenario.name}</span>
              <Button type="button" tone="secondary" size="small" onClick={() => setBrowsing(null)}>All scenarios</Button>
            </div>
            <RevisionList organizationId={organizationId} scenario={browsing.scenario} page={browsing.page} onPage={(page) => setBrowsing({ ...browsing, page })} label="Revisions to add"
              actions={(row) => {
                const pick = { scenarioId: browsing.scenario.id, name: browsing.scenario.name, revision: row.revision };
                return <Button type="button" tone="secondary" size="small" disabled={chosen.has(pickKey(pick))} onClick={() => change([...picks, pick])}
                  aria-label={`Add revision ${row.revision}`}>{chosen.has(pickKey(pick)) ? 'Added' : 'Add'}</Button>;
              }} />
          </div>
        ) : (
          <ScenarioList organizationId={organizationId} state={list} onState={setList} label="Scenarios to compare"
            onChoose={async (row) => { setBrowsing({ scenario: row, page: 1 }); return null; }} />
        )
      ) : null}
      <DialogFooter>
        <Button tone="secondary" onClick={onClose}>Close</Button>
        <Button disabled={pending || picks.length < 2} onClick={compare}>Compare</Button>
      </DialogFooter>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {result ? <ComparisonTables result={result} /> : null}
    </ScenarioDialog>
  );
}

function ComparisonTables({ result }: { result: { comparison: RevisionComparison; labels: string[] } }) {
  const { comparison, labels } = result;
  if (!comparison.comparable) return <p className="m-0 text-sm text-warning" role="status">{comparison.reason}</p>;
  const table = (title: string, rows: typeof comparison.figures, withChanges: boolean): ReactNode => (
    <TableScroll>
      <Table aria-label={title}>
        <TableHeader>
          <TableRow>
            <TableHeaderCell className="min-w-32 whitespace-normal">{title}</TableHeaderCell>
            {labels.map((label) => (
              <TableHeaderCell key={label} numeric className="min-w-40 whitespace-normal break-words">{label}</TableHeaderCell>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key} data-row={row.key}>
              <TableHeaderCell scope="row" className="whitespace-nowrap">{row.label}</TableHeaderCell>
              {row.values.map((value, index) => (
                <TableCell key={index} numeric className="whitespace-nowrap">
                  {value}
                  {withChanges && row.changes[index] ? <span className="block text-xs text-muted" data-change>{row.changes[index]}</span> : null}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableScroll>
  );
  return (
    <div className="grid gap-3" aria-live="polite">
      {table(`Per ${comparison.unit} · ${comparison.currency}`, comparison.figures, true)}
      {comparison.inputs.length ? table('Inputs that differ', comparison.inputs, false) : null}
    </div>
  );
}

function RenameDialog({ organizationId, scenario, onClose, onRenamed }: { organizationId: string; scenario: PricingScenarioSummary; onClose: () => void; onRenamed: (next: PricingScenarioSummary) => void }) {
  const [name, setName] = useState(scenario.name);
  const [note, setNote] = useState(scenario.decisionNote ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <ScenarioDialog onClose={onClose}>
      <DialogHeader><DialogTitle>Rename scenario</DialogTitle></DialogHeader>
      <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const result = await renameScenarioAction({ organizationId, scenarioId: scenario.id, name, decisionNote: note || null });
          if (result.ok) onRenamed(result.scenario); else setError(result.error);
        });
      }}>
        <div className="grid gap-1">
          <FieldLabel htmlFor="rename-name">Name</FieldLabel>
          <TextInput id="rename-name" value={name} maxLength={120} autoComplete="off" onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="grid gap-1">
          <FieldLabel htmlFor="rename-note">Decision note</FieldLabel>
          <TextArea id="rename-note" value={note} rows={3} maxLength={2000} size="small" onChange={(event) => setNote(event.target.value)} />
        </div>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <DialogFooter>
          <Button type="button" tone="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending || !name.trim()}>Save</Button>
        </DialogFooter>
      </form>
    </ScenarioDialog>
  );
}

function DuplicateDialog({ organizationId, scenario, revision, dirty, requestId, onClose, onDuplicated }: {
  organizationId: string; scenario: PricingScenarioSummary; revision: PricingScenarioRevision; dirty: boolean; requestId: string; onClose: () => void; onDuplicated: (next: OpenedScenario) => void;
}) {
  const [name, setName] = useState(`${scenario.name} copy`);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <ScenarioDialog onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Duplicate scenario</DialogTitle>
        <DialogDescription>{`Copies revision ${revision.revision} as saved into revision 1 of a new scenario.${dirty ? ` ${DISCARD_NOTE}` : ''}`}</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        start(async () => {
          const result = await duplicateScenarioAction({ organizationId, scenarioId: scenario.id, revision: revision.revision, name, requestId });
          if (result.ok) onDuplicated(result); else setError(result.error);
        });
      }}>
        <div className="grid gap-1">
          <FieldLabel htmlFor="duplicate-name">Name</FieldLabel>
          <TextInput id="duplicate-name" value={name} maxLength={120} autoComplete="off" onChange={(event) => setName(event.target.value)} />
        </div>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <DialogFooter>
          <Button type="button" tone="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending || !name.trim()}>Duplicate</Button>
        </DialogFooter>
      </form>
    </ScenarioDialog>
  );
}

/**
 * The catalog as it reads now against what this revision saved, with each change stated and what it
 * does to each strategy's catalog difference. Saves a new revision only when confirmed, checked
 * against exactly these figures; this revision keeps what it saved.
 */
function RefreshDialog({ organizationId, scenario, revision, requestId, onClose, onSaved }: {
  organizationId: string; scenario: PricingScenarioSummary; revision: PricingScenarioRevision; requestId: string;
  onClose: () => void; onSaved: (next: OpenedScenario) => void;
}) {
  const [preview, setPreview] = useState<CatalogRefreshPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    let current = true;
    void previewCatalogRefreshAction({ organizationId, scenarioId: scenario.id, revision: revision.revision }).then((result) => {
      if (!current) return;
      if (result.ok) setPreview(result); else setError(result.error);
    });
    return () => { current = false; };
  }, [organizationId, scenario.id, revision.revision]);
  const saved = revision.catalog!;
  const money = (minor: number | null) => (minor === null ? 'Not compared' : `${minor > 0 ? '+' : minor < 0 ? '−' : ''}${revisionMoney(Math.abs(minor), revision.currency, revision.currencyDigits)}`);
  return (
    <ScenarioDialog onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Refresh catalog price</DialogTitle>
      </DialogHeader>
      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{`Revision ${revision.revision}`}</dt>
        <dd className="m-0 tabular-nums">{`${saved.name} · ${revisionMoney(saved.amountMinor, saved.currency, saved.currency === revision.currency ? revision.currencyDigits : 2)} · read ${shortDate(saved.readAt)}`}</dd>
        {preview?.changes.map((change) => (
          <div key={change} className="contents"><dt className="text-muted">Catalog now</dt><dd className="m-0 tabular-nums">{change}</dd></div>
        ))}
      </dl>
      {preview && !preview.blocked ? (
        <TableScroll>
          <Table aria-label="Catalog difference">
            <TableHeader>
              <TableRow>
                <TableHeaderCell>Catalog difference</TableHeaderCell>
                <TableHeaderCell numeric>{`Revision ${revision.revision}`}</TableHeaderCell>
                <TableHeaderCell numeric>{`Revision ${scenario.currentRevision + 1}`}</TableHeaderCell>
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.strategies.map((row) => (
                <TableRow key={row.key}>
                  <TableHeaderCell scope="row">{row.label}</TableHeaderCell>
                  <TableCell numeric>{money(row.before)}</TableCell>
                  <TableCell numeric>{money(row.after)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableScroll>
      ) : null}
      {preview?.blocked ? <p className="m-0 text-sm text-muted" role="status">{preview.blocked}</p> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
      <DialogFooter>
        <Button tone="secondary" onClick={onClose}>Cancel</Button>
        <Button disabled={pending || !preview || Boolean(preview.blocked) || !preview.reviewed} onClick={() => start(async () => {
          if (!preview?.reviewed) return;
          const result = await saveScenarioAction({
            organizationId, scenarioId: scenario.id, expectedRevision: scenario.currentRevision, requestId,
            name: null, pricedUnit: revision.pricedUnit, draft: revisionDraft(revision), rationale: 'Catalog price refreshed', reviewed: preview.reviewed, catalogFromRevision: null,
          });
          if (result.ok) onSaved(result); else setError(result.error);
        })}>{`Save as revision ${scenario.currentRevision + 1}`}</Button>
      </DialogFooter>
    </ScenarioDialog>
  );
}
