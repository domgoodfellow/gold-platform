'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { PageTemplate, SectionPattern, SiteTemplate, WebsiteContent, WebsiteSection } from '@/lib/domain/public-site/schema';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { ErrorText } from '@/components/controls/inputs';
import { ViewportControl } from '@/components/display/preview-surface';
import { cx, FOCUS_RING } from '@/components/class-names';
import {
  addNavigationExternal, addNavigationPage, addPage, addSection, blankPage, completePage, duplicatePage, duplicateSection,
  moveNavigationItem, moveSection, newId, pageFromTemplate, removeNavigationItem, removePage, removeSection,
  setHomepage, updateFrame, updateNavigationItem, withLook, updatePage, updateSection,
} from '@/lib/domain/public-site/composition';
import type { CompositionTemplate, EditorRevision, PublicWebsiteSnapshot, RevisionHistoryEntry, SiteExperience } from '@/lib/domain/public-site/public-site';
import {
  createDraftAction,
  discardDraftAction,
  publishRevisionAction,
  restartFromPublishedAction,
  saveDraftAction,
  compositionTemplateDocumentAction,
  saveCompositionTemplateAction,
  submitRevisionAction,
  type WebsiteActionState,
} from '@/features/studio/website/actions';
import { useUnsavedChanges } from '@/components/controls/use-unsaved-changes';
import { ExternalLink, Redo2, Undo2 } from 'lucide-react';
import { Arrivals, movingCompositions, type Playhead } from './arrivals';
import { WebsiteMap } from './website-map';
import { EditorLayout } from '../editor-layout';
import { SiteStructure } from './site-structure';
import { WebsiteCanvas, type Viewport } from './website-canvas';
import { PageInspector } from './page-inspector';
import { SectionEditor } from './section-editors';
import { SectionLibrary } from './section-library';
import { NavigationEditor } from './navigation-editor';
import { ColoursInspector, FooterInspector, HeaderInspector } from './frame-inspector';
import { CreateWebsite } from './create-website';
import { WebsiteHistorySheet } from './website-history-sheet';
import { HOME_STARTER_OVERVIEW, homeStarter } from '@/features/marketing-site/home-starter';
import { builtInPage, builtInRest, BUILT_IN_PAGES, isServedPath, pageOffering, SERVED_PATHS, servedFromWebsite } from '@/lib/marketing/pages';
import { isSection, type FormOption, type Selection } from './types';
import { Card } from '@/components/surfaces/card';

type Mode = 'map' | 'edit' | 'preview';
const MODES: { value: Mode; label: string }[] = [{ value: 'map', label: 'Map' }, { value: 'edit', label: 'Edit' }, { value: 'preview', label: 'Preview' }];
/** Changes closer together than this are one step to undo: a word typed, a border dragged. */
const ONE_STEP = 700;
const STEPS = 100;

const INITIAL: WebsiteActionState = { error: null };

/** What frames the site wherever it is drawn: the experience, the business's public profile, brand and logo. */
export type WebsiteFrame = {
  experience: SiteExperience;
  profile: PublicWebsiteSnapshot['profile'];
  brand: PublicWebsiteSnapshot['brand'];
  logoSrc: string | null;
};

/** Feedback after an action is a toast; a refusal stays on screen beside the control. */
function useActionFeedback(state: WebsiteActionState) {
  useEffect(() => { if (state.success) toast.success(state.success); }, [state]);
}

/** In the business's own time zone, so the server and the browser write the same words. */
export const formatWhen = (value: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value));

/** Opening history from a link (`?panel=history`), and forgetting the link once it is closed. */
function useHistoryPanel(initiallyOpen: boolean) {
  const [open, setOpen] = useState(initiallyOpen);
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next && typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('panel')) { url.searchParams.delete('panel'); window.history.replaceState(window.history.state, '', url); }
    }
  };
  return { open, onOpenChange };
}

/** No working revision: the website is published and nothing is being changed. */
function NoDraftState({ organizationId, timezone, published, history, historyOpen }: { organizationId: string; timezone: string; published: EditorRevision | null; history: RevisionHistoryEntry[]; historyOpen: boolean }) {
  const [createState, createAction, creating] = useActionState(createDraftAction, INITIAL);
  useActionFeedback(createState);
  const panel = useHistoryPanel(historyOpen);
  return (
    <div className="grid min-w-0 gap-4">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-3 flex-row">
        <span className="text-sm font-medium">{published ? `Revision ${published.number} · Published` : 'Nothing published'}</span>
        <div className="flex flex-wrap items-center gap-2">
          <WebsiteHistorySheet organizationId={organizationId} timezone={timezone} history={history} workingId={null} publishedId={published?.id ?? null} {...panel} />
          {published ? <ButtonLink tone="secondary" size="small" href={`/preview/${organizationId}/${published.id}`} target="_blank">View published</ButtonLink> : null}
          <form action={createAction}>
            <input type="hidden" name="organizationId" value={organizationId} />
            <Button size="small" disabled={creating}>{published ? 'Create draft from published website' : 'Create draft'}</Button>
          </form>
        </div>
      </Card>
      <ErrorText>{createState.error}</ErrorText>
    </div>
  );
}

/**
 * The working revision's standing against the published one. Only a stale draft — started before
 * the revision visitors now see — gets a persistent alert: publishing it would replace newer content.
 * It offers both ways forward: look at the published revision, or set this draft aside and edit a
 * new one started from it (ADR-058: never merged automatically).
 */
function StaleAlert({ organizationId, working, published, dirty }: { organizationId: string; working: EditorRevision; published: EditorRevision | null; dirty: boolean }) {
  const [restartState, restartAction, restarting] = useActionState(restartFromPublishedAction, INITIAL);
  useActionFeedback(restartState);
  if (!working.stale || !published) return null;
  const formId = `restart-${working.id}`;
  return (
    <Alert variant="warning" data-stale-draft>
      <AlertTitle>Draft is based on an older revision.</AlertTitle>
      <AlertDescription>
        <p>Publishing this draft would replace revision {published.number}.</p>
        <form id={formId} action={restartAction}>
          <input type="hidden" name="organizationId" value={organizationId} />
          <input type="hidden" name="revisionId" value={working.id} />
        </form>
        <div className="mt-2 flex flex-wrap gap-2">
          <ConfirmSubmit
            formId={formId}
            label={`Edit revision ${published.number} instead`}
            confirmLabel={`Start from revision ${published.number}`}
            description={`Revision ${working.number}${dirty ? ' and your unsaved changes' : ''} will be discarded; it stays in history and can be restored. A new draft starts from revision ${published.number}, the published website.`}
            tone="secondary"
            size="small"
            pending={restarting}
          />
          <ButtonLink tone="secondary" size="small" href={`/preview/${organizationId}/${published.id}`} target="_blank">View revision {published.number}</ButtonLink>
        </div>
        <ErrorText>{restartState.error}</ErrorText>
      </AlertDescription>
    </Alert>
  );
}

function Editor({ organizationId, timezone, frame, working, published, history, forms, pageTemplates, sectionPatterns, historyOpen, compositionTemplates }: {
  organizationId: string;
  /** The business's composition templates where compositions are offered (GildOps' own site); null elsewhere. */
  compositionTemplates: CompositionTemplate[] | null;
  timezone: string;
  frame: WebsiteFrame;
  working: EditorRevision;
  published: EditorRevision | null;
  history: RevisionHistoryEntry[];
  forms: FormOption[];
  pageTemplates: PageTemplate[];
  sectionPatterns: SectionPattern[];
  historyOpen: boolean;
}) {
  const start: WebsiteContent = { pages: working.pages, navigation: working.navigation, ...(working.frame === undefined ? {} : { frame: working.frame }) };
  const [content, setContent] = useState<WebsiteContent>(start);
  const [submittedSnapshot, setSubmittedSnapshot] = useState(() => JSON.stringify(start));
  const [savedSnapshot, setSavedSnapshot] = useState(() => JSON.stringify(start));
  const [savedAt, setSavedAt] = useState<string | null>(working.updatedAt ?? null);
  const [pageId, setPageId] = useState(() => (working.pages.find((page) => page.isHome) ?? working.pages[0]!).id);
  const [selected, setSelected] = useState<Selection>('page');
  const [viewport, setViewport] = useState<Viewport>('desktop');
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [templates, setTemplates] = useState(compositionTemplates);
  // The canvas shows compositions whole unless the inspector holds them at a point.
  const [scrub, setScrub] = useState<number | null>(null);
  const [playhead, setPlayhead] = useState<Playhead | null>(null);
  const [mode, setMode] = useState<Mode>('edit');
  const [past, setPast] = useState<WebsiteContent[]>([]);
  const [future, setFuture] = useState<WebsiteContent[]>([]);
  const changed = useRef(0);
  // The piece of the selected composition being worked on, shared by the canvas and the inspector.
  const [piece, setPiece] = useState<string | null>(null);
  const panel = useHistoryPanel(historyOpen);
  const inspectorRef = useRef<HTMLFieldSetElement>(null);

  // Choosing a section's part in Structure brings its field into view in Inspector, ready to type.
  useEffect(() => {
    if (!isSection(selected) || !selected.part) return;
    const target = inspectorRef.current?.querySelector<HTMLElement>(`[data-part="${selected.part}"]`);
    target?.scrollIntoView?.({ block: 'nearest' });
    target?.querySelector<HTMLElement>('input, textarea, button')?.focus({ preventScroll: true });
  }, [selected]);

  const [saveState, saveAction, saving] = useActionState(saveDraftAction, INITIAL);
  const [submitState, submitAction, submitting] = useActionState(submitRevisionAction, INITIAL);
  const [publishState, publishAction, publishing] = useActionState(publishRevisionAction, INITIAL);
  const [discardState, discardAction, discarding] = useActionState(discardDraftAction, INITIAL);
  useActionFeedback(saveState);
  useActionFeedback(submitState);
  useActionFeedback(publishState);
  useActionFeedback(discardState);

  // A successful save is what makes the just-saved content "the saved draft" — the snapshot Send
  // for review and the exact /preview route both read from here on. Adjusted during render (the
  // "previous props" pattern) rather than an effect, since `saveState` changing IS the render.
  const [processedSaveState, setProcessedSaveState] = useState(saveState);
  if (saveState !== processedSaveState) {
    setProcessedSaveState(saveState);
    if (saveState.success) { setSavedSnapshot(submittedSnapshot); setSavedAt(new Date().toISOString()); }
  }

  const dirty = JSON.stringify(content) !== savedSnapshot;

  useUnsavedChanges(dirty);

  const isDraft = working.status === 'draft';
  const home = content.pages.find((page) => page.isHome) ?? content.pages[0]!;
  const page = content.pages.find((entry) => entry.id === pageId) ?? home;
  const section = isSection(selected) ? page.sections.find((entry) => entry.id === selected.sectionId) ?? null : null;

  // GildOps' routes draw a built-in page until the website has one of its own at that path.
  const own = frame.experience === 'gildops_marketing';
  const builtIn = own ? SERVED_PATHS.filter((slug) => !content.pages.some((entry) => entry.slug === slug)).map((slug) => ({ slug, name: BUILT_IN_PAGES[slug].name })) : [];

  const change = (next: WebsiteContent) => {
    if (!isDraft || next === content) return;
    const now = Date.now();
    if (now - changed.current > ONE_STEP) setPast([...past, content].slice(-STEPS));
    changed.current = now;
    setFuture([]);
    setContent(next);
  };
  const step = (from: WebsiteContent[], setFrom: typeof setPast, to: WebsiteContent[], setTo: typeof setPast) => {
    const next = from.at(-1);
    if (!next) return;
    changed.current = 0;
    setFrom(from.slice(0, -1));
    setTo([...to, content]);
    setContent(next);
  };
  const undo = () => step(past, setPast, future, setFuture);
  const redo = () => step(future, setFuture, past, setPast);
  const keys = useRef({ undo, redo });
  useEffect(() => { keys.current = { undo, redo }; });
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      // A field undoes its own typing.
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z' || (event.target as Element | null)?.closest?.('input, textarea, [contenteditable]')) return;
      event.preventDefault();
      if (event.shiftKey) keys.current.redo(); else keys.current.undo();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, []);
  const openPiece = (sectionId: string, next: string) => { setSelected({ sectionId }); setPiece(next); };
  const identityFields = (
    <>
      <input type="hidden" name="organizationId" value={organizationId} />
      <input type="hidden" name="revisionId" value={working.id} />
    </>
  );
  const previewBase = `/preview/${organizationId}/${working.id}`;
  const previewHref = page.isHome ? previewBase : `${previewBase}/${page.slug}`;
  const formNames = Object.fromEntries(forms.map((form) => [form.id, form.name]));
  const discardFormId = `discard-${working.id}`;
  const replaceFormId = `replace-${working.id}`;

  const onAddSection = (added: WebsiteSection) => {
    change(addSection(content, page.id, added));
    setSelected({ sectionId: added.id });
    setLibraryOpen(false);
  };

  const structure = (
    <SiteStructure
      content={content} pageId={page.id} selected={selected} disabled={!isDraft} pageTemplates={pageTemplates} builtIn={builtIn}
      onEditBuiltIn={(slug) => {
        if (!isServedPath(slug)) return;
        const created = builtInPage(slug, newId);
        change(addPage(content, created));
        setPageId(created.id);
        setSelected('page');
      }}
      onSelectPage={(id) => { setPageId(id); setSelected('page'); setPlayhead(null); if (mode === 'map') setMode('edit'); }} onSelect={(next) => { setSelected(next); setPiece(null); }}
      piece={piece} onPiece={openPiece}
      onAddPage={(name, templateKey) => {
        const template = pageTemplates.find((entry) => entry.key === templateKey);
        const created = template ? { ...pageFromTemplate(content, template), name } : blankPage(content, name);
        change(addPage(content, created));
        setPageId(created.id);
        setSelected('page');
      }}
      onAddSection={() => setLibraryOpen(true)}
      onMoveSection={(sectionId, direction) => change(moveSection(content, page.id, sectionId, direction))}
      onDuplicateSection={(sectionId) => {
        const result = duplicateSection(content, page.id, sectionId);
        change(result.content);
        if (result.section) setSelected({ sectionId: result.section.id });
      }}
      onRemoveSection={(sectionId) => {
        change(removeSection(content, page.id, sectionId));
        setSelected('page');
      }}
    />
  );

  const navigation = (
    <NavigationEditor
      content={content} disabled={!isDraft}
      onAddPage={(id) => change(addNavigationPage(content, id))}
      onAddExternal={() => change(addNavigationExternal(content))}
      onChange={(item) => change(updateNavigationItem(content, item))}
      onMove={(id, direction) => change(moveNavigationItem(content, id, direction))}
      onRemove={(id) => change(removeNavigationItem(content, id))}
    />
  );

  const inspector = (
    <fieldset ref={inspectorRef} disabled={!isDraft} className="contents">
      {selected === 'header' ? (
        <HeaderInspector organizationId={organizationId} experience={frame.experience} profile={frame.profile} navigation={navigation} content={content.frame} onChange={(header) => change(updateFrame(content, 'header', header))} />
      ) : selected === 'footer' ? (
        <FooterInspector organizationId={organizationId} experience={frame.experience} profile={frame.profile} content={content.frame} onChange={(footer) => change(updateFrame(content, 'footer', footer))} />
      ) : selected === 'colours' ? (
        <ColoursInspector look={content.frame?.look ?? null} onLook={(look) => change(withLook(content, look))} theme={content.frame?.theme} onChange={(theme) => change(updateFrame(content, 'theme', theme))} />
      ) : section ? (
        <SectionEditor
          // A new section is a new editor: its fields must not inherit the last one's focus or text.
          key={section.id}
          section={section}
          onChange={(next) => change(updateSection(content, page.id, next))}
          organizationId={organizationId}
          forms={forms}
          productPage={own ? pageOffering(page.slug)?.inSentence : undefined}
          composition={{ piece, onPiece: setPiece, templates: templates ?? [], onTemplatesChange: setTemplates, scrub, onScrub: setScrub, saveTemplate: saveCompositionTemplateAction, templateDocument: compositionTemplateDocumentAction }}
        />
      ) : (
        <PageInspector
          key={page.id}
          content={content}
          page={page}
          onChange={(patch) => change(updatePage(content, page.id, patch))}
          onSetHome={() => change(setHomepage(content, page.id))}
          onDuplicate={() => {
            const result = duplicatePage(content, page.id);
            change(result.content);
            if (result.page) { setPageId(result.page.id); setSelected('page'); }
          }}
          onDelete={() => {
            change(removePage(content, page.id).content);
            setPageId(home.id);
            setSelected('page');
          }}
          onAddToNavigation={() => change(addNavigationPage(content, page.id))}
          builtIn={!own || !servedFromWebsite(page) ? null : page.complete ? 'replaces' : 'opens'}
          onStartHome={own && page.isHome ? () => { change(withLook({ ...content, pages: content.pages.map((entry) => (entry.id === page.id ? { ...entry, sections: homeStarter(newId), presentation: { overview: HOME_STARTER_OVERVIEW } } : entry)) }, 'mended')); } : undefined}
          onComplete={() => { if (isServedPath(page.slug)) change(completePage(content, page.id, builtInRest(page.slug, newId))); }}
        />
      )}
    </fieldset>
  );

  // The persisted draft and the browser's unsaved edits are different things, said separately.
  const saveStatus = !isDraft
    ? 'Read-only while in review'
    : dirty ? 'Unsaved changes' : savedAt ? `Draft saved ${formatWhen(savedAt, timezone)}` : `Draft created ${formatWhen(working.createdAt, timezone)}`;
  const standing = published
    ? (published.createdSource === 'migration' ? `Revision ${published.number} is published (by a GildOps release)` : `Revision ${published.number} is published`)
    : 'Nothing published';

  const toolbarStart = (
    <div className="grid min-w-0 gap-0.5">
      <span className="truncate text-sm font-medium" data-working-revision={working.number}>Revision {working.number} · {isDraft ? 'Draft' : 'In review'}</span>
      <span className="flex min-w-0 flex-wrap gap-x-3 text-xs">
        <span className={cx(dirty ? 'font-medium text-foreground' : 'text-muted')} role="status">{saveStatus}</span>
        <span className="text-muted" data-published-revision={published?.number}>{standing}</span>
      </span>
    </div>
  );

  const toolbarEnd = (
    <>
      <span className="flex">
        <button type="button" aria-label="Undo" title="Undo" disabled={!past.length} onClick={undo} className={cx('grid size-8 place-items-center rounded-md hover:bg-hover disabled:opacity-30', FOCUS_RING)}><Undo2 aria-hidden className="size-4" /></button>
        <button type="button" aria-label="Redo" title="Redo" disabled={!future.length} onClick={redo} className={cx('grid size-8 place-items-center rounded-md hover:bg-hover disabled:opacity-30', FOCUS_RING)}><Redo2 aria-hidden className="size-4" /></button>
      </span>
      <WebsiteHistorySheet organizationId={organizationId} timezone={timezone} history={history} workingId={working.id} publishedId={published?.id ?? null} {...panel} />
      <ButtonLink tone="secondary" size="small" href={previewHref} target="_blank" aria-label="Open the last saved draft in a tab" title="Open the last saved draft in a tab">
        <ExternalLink aria-hidden className="size-4" />
      </ButtonLink>
      <form id={discardFormId} action={discardAction}>{identityFields}</form>
      <ConfirmSubmit
        formId={discardFormId}
        label="Discard draft"
        confirmLabel={`Discard revision ${working.number}`}
        description={`Revision ${working.number}${dirty ? ' and your unsaved changes' : ''} will no longer be edited or published. It stays in history and can be restored. The published website does not change.`}
        tone="secondary"
        size="small"
        pending={discarding}
      />
      {isDraft ? (
        <>
          <form action={saveAction} onSubmit={() => setSubmittedSnapshot(JSON.stringify(content))}>
            {identityFields}
            <input type="hidden" name="content" value={JSON.stringify(content)} />
            <Button size="small" disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
          </form>
          <form action={submitAction}>
            {identityFields}
            <Button tone="secondary" size="small" disabled={submitting || dirty} title={dirty ? 'Save your changes before sending for review.' : undefined}>
              Send for review
            </Button>
          </form>
        </>
      ) : working.stale && published ? (
        <>
          <form id={replaceFormId} action={publishAction}>
            {identityFields}
            <input type="hidden" name="replaceNewer" value="true" />
          </form>
          <ConfirmSubmit
            formId={replaceFormId}
            label="Publish"
            confirmLabel={`Replace revision ${published.number}`}
            description={`Revision ${published.number} was published after this draft was started. Publishing revision ${working.number} replaces it on the public website, with every page and the navigation.`}
            tone="primary"
            size="small"
            pending={publishing}
          />
        </>
      ) : (
        <form action={publishAction}>
          {identityFields}
          <Button size="small" disabled={publishing}>{publishing ? 'Publishing…' : 'Publish'}</Button>
        </form>
      )}
    </>
  );

  return (
    <div className="grid min-w-0 gap-3">
      <StaleAlert organizationId={organizationId} working={working} published={published} dirty={dirty} />
      {[saveState, submitState, publishState, discardState].map((state, index) => <ErrorText key={index}>{state.error}</ErrorText>)}

      <EditorLayout
        id="website"
        structure={structure}
        inspector={inspector}
        toolbarStart={toolbarStart}
        toolbarEnd={toolbarEnd}
        joined
        solo={mode === 'preview'}
        dock={mode === 'edit' && movingCompositions(page).length ? (
          <Arrivals page={page} playhead={playhead} onPlayhead={setPlayhead} selected={isSection(selected) ? selected.sectionId : null} piece={piece} onPiece={openPiece} onSection={isDraft ? (next) => change(updateSection(content, page.id, next)) : undefined} />
        ) : null}
        canvasTools={(
          <>
            <div role="group" aria-label="Show" className="flex gap-0.5 rounded-lg bg-secondary p-0.5">
              {MODES.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={mode === value} onClick={() => { setMode(value); setPlayhead(null); }} className={cx('rounded-md px-3 py-1.5 text-xs font-medium text-muted hover:text-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm', FOCUS_RING)}>{label}</button>
              ))}
            </div>
            {mode === 'map' ? null : <ViewportControl value={viewport} onChange={setViewport} label="Canvas width" />}
          </>
        )}
      >
        {mode === 'map' ? (
          <WebsiteMap
            experience={frame.experience}
            site={{ pages: content.pages, navigation: content.navigation, profile: frame.profile, brand: frame.brand, frame: content.frame ?? undefined }}
            logoSrc={frame.logoSrc} formNames={formNames} pageId={page.id}
            onOpen={(id) => { setPageId(id); setSelected('page'); setMode('edit'); }}
          />
        ) : <WebsiteCanvas
          key={mode}
          playing={mode === 'preview'}
          onPage={(id) => { setPageId(id); setSelected('page'); }}
          playhead={playhead}
          experience={frame.experience}
          site={{ pages: content.pages, navigation: content.navigation, profile: frame.profile, brand: frame.brand, frame: content.frame ?? undefined }}
          page={page}
          logoSrc={frame.logoSrc}
          selected={selected}
          onSelect={(next) => { setSelected(next); setPiece(null); }}
          viewport={viewport}
          formNames={formNames}
          compositionProgress={scrub}
          onSection={isDraft ? (next) => change(updateSection(content, page.id, next)) : undefined}
          piece={piece}
          onPiece={setPiece}
        />}
      </EditorLayout>

      <SectionLibrary
        open={libraryOpen} onOpenChange={setLibraryOpen} forms={forms} patterns={sectionPatterns} onAdd={onAddSection}
        compositions={templates ? { organizationId, templates, templateDocument: compositionTemplateDocumentAction } : null}
      />
    </div>
  );
}

/**
 * Studio's Website workbench: Structure, Canvas and Inspector over one whole website, a toolbar that
 * names the working and published revisions apart, and the review → publish path. With no website
 * at all it offers to create one; with a published website and no draft, to start one. Opening it,
 * its history or a preview, and changing the canvas width, never creates a revision.
 */
export function WebsiteWorkbench({ organizationId, timezone = 'UTC', hasWebsite, frame, working, published, history, forms, siteTemplates, pageTemplates, sectionPatterns, initialPanel = null, compositionTemplates = null }: {
  organizationId: string;
  /** The business's time zone, for every date shown. */
  timezone?: string;
  hasWebsite: boolean;
  frame: WebsiteFrame | null;
  forms: FormOption[];
  working: EditorRevision | null;
  published: EditorRevision | null;
  history: RevisionHistoryEntry[];
  siteTemplates: SiteTemplate[];
  pageTemplates: PageTemplate[];
  sectionPatterns: SectionPattern[];
  /** `history` when the page was opened to review publishing and history. */
  initialPanel?: 'history' | null;
  /** Where compositions are offered (GildOps' own site), the business's templates; null elsewhere. */
  compositionTemplates?: CompositionTemplate[] | null;
}) {
  if (!hasWebsite || !frame) return <CreateWebsite organizationId={organizationId} templates={siteTemplates} />;
  if (!working) return <NoDraftState organizationId={organizationId} timezone={timezone} published={published} history={history} historyOpen={initialPanel === 'history'} />;
  return (
    <Editor
      // Local editing state is only meant to initialize once per revision; keying on the revision
      // id forces a fresh mount when a draft appears, is replaced, or moves to a different id.
      key={working.id}
      organizationId={organizationId} timezone={timezone} frame={frame} working={working} published={published} history={history} forms={forms}
      pageTemplates={pageTemplates} sectionPatterns={sectionPatterns} historyOpen={initialPanel === 'history'}
      compositionTemplates={compositionTemplates}
    />
  );
}
