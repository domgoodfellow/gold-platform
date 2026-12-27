'use client';

import { useActionState, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { ClientIdentity, PageTemplate, SectionPattern, SiteShare, SiteTemplate, WebsiteContent, WebsiteSection } from '@/lib/domain/public-site/schema';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, ButtonLink } from '@/components/controls/button';
import { ConfirmSubmit } from '@/components/controls/confirm-submit';
import { ErrorText } from '@/components/controls/inputs';
import { ViewportControl } from '@/components/display/preview-surface';
import { cx, FOCUS_RING } from '@/components/class-names';
import {
  addNavigationExternal, addNavigationPage, addPage, addSection, blankPage, completePage, duplicatePage, duplicateSection,
  moveNavigationItem, moveSection, newId, pageFromTemplate, removeNavigationItem, removePage, removeSection,
  setHomepage, updateFrame, updateNavigationItem, withLook, withPresentation, updatePage, updateSection,
} from '@/lib/domain/public-site/composition';
import type { CompositionTemplate, EditorRevision, PublicWebsiteSnapshot, RevisionHistoryEntry, SiteExperience } from '@/lib/domain/public-site/public-site';
import {
  createDraftAction,
  publishRevisionAction,
  saveDraftAction,
  compositionTemplateDocumentAction,
  saveCompositionTemplateAction,
  submitRevisionAction,
  type WebsiteActionState,
} from '@/features/studio/website/actions';
import { useUnsavedChanges } from '@/components/controls/use-unsaved-changes';
import { ExternalLink, Redo2, Undo2 } from 'lucide-react';
import { Arrivals, type Playhead } from './arrivals';
import { WebsiteMap } from './website-map';
import { EditorLayout } from '../editor-layout';
import { SiteStructure } from './site-structure';
import { WebsiteCanvas, type Viewport } from './website-canvas';
import { PageInspector } from './page-inspector';
import { SectionEditor } from './section-editors';
import { StoneInspector, useStone } from './stone-editor';
import { SectionLibrary } from './section-library';
import { NavigationEditor } from './navigation-editor';
import { ColoursInspector, FooterInspector, HeaderInspector } from './frame-inspector';
import { CreateWebsite } from './create-website';
import { WebsiteHistorySheet } from './website-history-sheet';
import { ShareSheet } from './share-sheet';
import { ClientDetails, HandOver, type AccountChoice } from './client-websites';
import { HOME_STARTER_OVERVIEW, homeStarter, mendedPage } from '@/features/marketing-site/home-starter';
import { builtInPage, builtInRest, BUILT_IN_PAGES, isServedPath, pageOffering, SERVED_PATHS, servedFromWebsite } from '@/lib/marketing/pages';
import { isSection, type FormOption, type Selection } from './types';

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

/** The website went live from another version after this one was started: publishing would replace it. */
function StaleAlert({ organizationId, version, published, dirty }: { organizationId: string; version: EditorRevision; published: EditorRevision | null; dirty: boolean }) {
  const [openState, openAction, opening] = useActionState(createDraftAction, INITIAL);
  useActionFeedback(openState);
  if (!version.stale || !published) return null;
  const formId = `open-live-${version.id}`;
  return (
    <Alert variant="warning" data-stale-draft>
      <AlertTitle>The live website is newer than this version.</AlertTitle>
      <AlertDescription>
        <p>Version {published.number} went live after this one was started. Publishing this one would replace it.</p>
        <form id={formId} action={openAction}>
          <input type="hidden" name="organizationId" value={organizationId} />
          <input type="hidden" name="fromRevisionId" value={published.id} />
        </form>
        <div className="mt-2 flex flex-wrap gap-2">
          <ConfirmSubmit
            formId={formId}
            label={`Edit version ${published.number} instead`}
            confirmLabel={`Open version ${published.number}`}
            description={dirty ? `Your unsaved changes will be lost. Save first to keep them as a version.` : `Version ${version.number} stays in history and can be opened again.`}
            tone="secondary"
            size="small"
            pending={opening}
          />
          <ButtonLink tone="secondary" size="small" href={`/preview/${organizationId}/${published.id}`} target="_blank">View version {published.number}</ButtonLink>
        </div>
        <ErrorText>{openState.error}</ErrorText>
      </AlertDescription>
    </Alert>
  );
}

/** A website being built for a customer: who for, and where it can be handed over. */
export type ClientProject = { siteId: string; client: ClientIdentity; accounts: readonly AccountChoice[] };

const contentOf = (version: EditorRevision): WebsiteContent => ({ pages: version.pages, navigation: version.navigation, ...(version.frame === undefined ? {} : { frame: version.frame }) });

function Editor({ organizationId, timezone, frame, version, mayPublish, published, project, shares, origin, history, forms, pageTemplates, sectionPatterns, historyOpen, compositionTemplates }: {
  organizationId: string;
  /** The business's composition templates where compositions are offered (GildOps' own site); null elsewhere. */
  compositionTemplates: CompositionTemplate[] | null;
  timezone: string;
  frame: WebsiteFrame;
  /** The newest version, or the live one while nothing newer exists. */
  version: EditorRevision;
  /** Without it, a version is sent for review instead. */
  mayPublish: boolean;
  project: ClientProject | null;
  shares: readonly SiteShare[];
  /** This deployment's address, for the links it hands out. */
  origin: string;
  published: EditorRevision | null;
  history: RevisionHistoryEntry[];
  forms: FormOption[];
  pageTemplates: PageTemplate[];
  sectionPatterns: SectionPattern[];
  historyOpen: boolean;
}) {
  const start = contentOf(version);
  const [content, setContent] = useState<WebsiteContent>(start);
  const [submittedSnapshot, setSubmittedSnapshot] = useState(() => JSON.stringify(start));
  const [savedSnapshot, setSavedSnapshot] = useState(() => JSON.stringify(start));
  // A copy opened from history keeps its id when another version is opened over it untouched.
  const opened = `${version.id}:${version.copiedFromRevisionId ?? ''}`;
  const [shown, setShown] = useState(opened);
  const [pageId, setPageId] = useState(() => (version.pages.find((page) => page.isHome) ?? version.pages[0]!).id);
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
  useActionFeedback(saveState);
  useActionFeedback(submitState);
  useActionFeedback(publishState);

  // What was just saved is a version of its own now. Adjusted during render (the "previous props"
  // pattern) rather than in an effect, since the action's result changing IS the render.
  const [processed, setProcessed] = useState({ saveState, publishState });
  if (saveState !== processed.saveState || publishState !== processed.publishState) {
    const latest = saveState !== processed.saveState ? saveState : publishState;
    setProcessed({ saveState, publishState });
    if (latest.versionId) { setSavedSnapshot(submittedSnapshot); }
  }
  // A version opened from history, or saved by somebody else, takes the place of what is on screen;
  // this editor's own save does not, so the page, the selection and undo stay where they are.
  if (opened !== shown) {
    setShown(opened);
    if (version.id !== saveState.versionId && version.id !== publishState.versionId) {
      setContent(start); setSavedSnapshot(JSON.stringify(start)); setPast([]); setFuture([]); setSelected('page'); setPiece(null);
      if (!version.pages.some((entry) => entry.id === pageId)) setPageId((version.pages.find((entry) => entry.isHome) ?? version.pages[0]!).id);
    }
  }

  const dirty = JSON.stringify(content) !== savedSnapshot;

  useUnsavedChanges(dirty);

  const home = content.pages.find((page) => page.isHome) ?? content.pages[0]!;
  const page = content.pages.find((entry) => entry.id === pageId) ?? home;
  const section = isSection(selected) ? page.sections.find((entry) => entry.id === selected.sectionId) ?? null : null;

  // GildOps' routes draw a built-in page until the website has one of its own at that path.
  const own = frame.experience === 'gildops_marketing';
  const builtIn = own ? SERVED_PATHS.filter((slug) => !content.pages.some((entry) => entry.slug === slug)).map((slug) => ({ slug, name: BUILT_IN_PAGES[slug].name })) : [];

  const change = (next: WebsiteContent) => {
    if (next === content) return;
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
  // The mended look's stone, page by page: its cracks are worked on over the page itself.
  const mended = own && content.frame?.look === 'mended';
  const stone = useStone(page.presentation?.stone, (next) => change(updatePage(content, page.id, { presentation: withPresentation(page.presentation, { stone: next }) })));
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
      <input type="hidden" name="revisionId" value={version.id} />
    </>
  );
  const details = project ? <ClientDetails organizationId={organizationId} siteId={project.siteId} client={project.client} /> : undefined;
  const previewBase = `/preview/${organizationId}/${version.id}`;
  const previewHref = page.isHome ? previewBase : `${previewBase}/${page.slug}`;
  const formNames = Object.fromEntries(forms.map((form) => [form.id, form.name]));
  const replaceFormId = `replace-${version.id}`;

  const onAddSection = (added: WebsiteSection) => {
    change(addSection(content, page.id, added));
    setSelected({ sectionId: added.id });
    setLibraryOpen(false);
  };

  const structure = (
    <SiteStructure
      content={content} pageId={page.id} selected={selected} disabled={false} pageTemplates={pageTemplates} builtIn={builtIn}
      onEditBuiltIn={(slug) => {
        if (!isServedPath(slug)) return;
        const created = mendedPage(builtInPage(slug, newId), content.frame?.look);
        change(addPage(content, created));
        setPageId(created.id);
        setSelected('page');
      }}
      onSelectPage={(id) => { setPageId(id); setSelected('page'); setPlayhead(null); if (mode === 'map') setMode('edit'); }} onSelect={(next) => { setSelected(next); setPiece(null); stone.setChosen(null); stone.setDrawing(null); if (next === 'cracks') { setMode('edit'); setViewport('desktop'); } }}
      cracks={mended}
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
      content={content} disabled={false}
      onAddPage={(id) => change(addNavigationPage(content, id))}
      onAddExternal={() => change(addNavigationExternal(content))}
      onChange={(item) => change(updateNavigationItem(content, item))}
      onMove={(id, direction) => change(moveNavigationItem(content, id, direction))}
      onRemove={(id) => change(removeNavigationItem(content, id))}
    />
  );

  const inspector = (
    <fieldset ref={inspectorRef} className="contents">
      {selected === 'header' ? (
        <HeaderInspector clientDetails={details} organizationId={organizationId} experience={frame.experience} profile={frame.profile} navigation={navigation} content={content.frame} onChange={(header) => change(updateFrame(content, 'header', header))} />
      ) : selected === 'footer' ? (
        <FooterInspector clientDetails={details} organizationId={organizationId} experience={frame.experience} profile={frame.profile} content={content.frame} onChange={(footer) => change(updateFrame(content, 'footer', footer))} />
      ) : selected === 'colours' ? (
        <ColoursInspector look={content.frame?.look ?? null} onLook={(look) => change(withLook(content, look))} theme={content.frame?.theme} onChange={(theme) => change(updateFrame(content, 'theme', theme))} />
      ) : selected === 'cracks' && mended ? (
        <StoneInspector studio={stone} onDone={() => setSelected('page')} />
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

  const live = version.id === published?.id;
  const approved = shares.some((share) => share.revisionId === version.id && share.response === 'approved');
  const submitted = version.status === 'in_review';
  const toolbarStart = (
    <div className="grid min-w-0 gap-0.5">
      <WebsiteHistorySheet organizationId={organizationId} timezone={timezone} history={history} currentId={version.id} publishedId={published?.id ?? null} dirty={dirty} {...panel}>
        <span data-working-revision={version.number} className="truncate">Version {version.number}{version.name ? ` · ${version.name}` : ''}{live ? ' · Live' : submitted ? ' · In review' : ''}{approved ? ' · Client approved' : ''}</span>
      </WebsiteHistorySheet>
      <span className="flex min-w-0 flex-wrap gap-x-3 text-xs">
        <span className={cx(dirty ? 'font-medium text-foreground' : 'text-muted')} role="status">{dirty ? 'Unsaved changes' : `Saved ${formatWhen(version.updatedAt ?? version.createdAt, timezone)}`}</span>
        {live || project ? null : <span className="text-muted" data-published-revision={published?.number}>{published ? `Version ${published.number} is live` : 'Nothing is live yet'}</span>}
      </span>
    </div>
  );

  // Publishing takes what is on screen: changes not saved yet are sent along and saved first.
  const onSend = () => setSubmittedSnapshot(JSON.stringify(content));
  const unsaved = dirty ? <input type="hidden" name="content" value={JSON.stringify(content)} /> : null;
  const toolbarEnd = (
    <>
      <span className="flex">
        <button type="button" aria-label="Undo" title="Undo" disabled={!past.length} onClick={undo} className={cx('grid size-8 place-items-center rounded-md hover:bg-hover disabled:opacity-30', FOCUS_RING)}><Undo2 aria-hidden className="size-4" /></button>
        <button type="button" aria-label="Redo" title="Redo" disabled={!future.length} onClick={redo} className={cx('grid size-8 place-items-center rounded-md hover:bg-hover disabled:opacity-30', FOCUS_RING)}><Redo2 aria-hidden className="size-4" /></button>
      </span>
      <ShareSheet organizationId={organizationId} timezone={timezone} versionId={version.id} versionNumber={version.number} shares={shares} clientName={project?.client.displayName ?? null} origin={origin} dirty={dirty} />
      <ButtonLink tone="secondary" size="small" href={previewHref} target="_blank" aria-label="Open the saved version in a tab" title="Open the saved version in a tab">
        <ExternalLink aria-hidden className="size-4" />
      </ButtonLink>
      <form action={saveAction} onSubmit={onSend}>
        {identityFields}
        <input type="hidden" name="content" value={JSON.stringify(content)} />
        <Button size="small" tone={mayPublish ? 'secondary' : 'primary'} disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save'}</Button>
      </form>
      {project ? <HandOver organizationId={organizationId} versionId={version.id} versionNumber={version.number} approved={approved} accounts={project.accounts} disabled={dirty} /> : null}
      {!mayPublish ? (
        <form action={submitAction}>
          {identityFields}
          <Button tone="secondary" size="small" disabled={submitting || dirty || live || submitted} title={dirty ? 'Save your changes before sending them for review.' : undefined}>{submitted ? 'In review' : 'Send for review'}</Button>
        </form>
      ) : project ? null : version.stale && published ? (
        <>
          <form id={replaceFormId} action={publishAction} onSubmit={onSend}>
            {identityFields}
            {unsaved}
            <input type="hidden" name="replaceNewer" value="true" />
          </form>
          <ConfirmSubmit
            formId={replaceFormId}
            label="Publish"
            confirmLabel={`Replace version ${published.number}`}
            description={`Version ${published.number} went live after this one was started. Publishing replaces it on the public website, with every page and the navigation.`}
            tone="primary"
            size="small"
            pending={publishing}
          />
        </>
      ) : (
        <form action={publishAction} onSubmit={onSend}>
          {identityFields}
          {unsaved}
          <Button size="small" disabled={publishing || (live && !dirty)}>{publishing ? 'Publishing…' : 'Publish'}</Button>
        </form>
      )}
    </>
  );

  return (
    <div className="grid min-w-0 gap-3">
      <StaleAlert organizationId={organizationId} version={version} published={published} dirty={dirty} />
      {[saveState, submitState, publishState].map((state, index) => <ErrorText key={index}>{state.error}</ErrorText>)}

      <EditorLayout
        id="website"
        structure={structure}
        inspector={inspector}
        toolbarStart={toolbarStart}
        toolbarEnd={toolbarEnd}
        joined
        solo={mode === 'preview'}
        dock={mode === 'edit' && own ? (
          <Arrivals page={page} playhead={playhead} onPlayhead={setPlayhead} selected={isSection(selected) ? selected.sectionId : null} piece={piece} onPiece={openPiece} onSection={(next) => change(updateSection(content, page.id, next))} />
        ) : null}
        canvasTools={(
          <>
            <div role="group" aria-label="Show" className="flex gap-0.5 rounded-lg bg-secondary p-0.5">
              {MODES.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={mode === value} onClick={() => { setMode(value); setPlayhead(null); }} className={cx('rounded-md px-3 py-1.5 text-xs font-medium text-muted hover:text-foreground aria-pressed:bg-surface aria-pressed:text-foreground aria-pressed:shadow-sm', FOCUS_RING)}>{label}</button>
              ))}
            </div>
            {mended && mode === 'edit' ? <button type="button" aria-pressed={selected === 'cracks'} onClick={() => { setSelected(selected === 'cracks' ? 'page' : 'cracks'); setViewport('desktop'); setPiece(null); setPlayhead(null); setScrub(null); stone.setChosen(null); stone.setDrawing(null); }} className={cx('rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-hover aria-pressed:bg-foreground aria-pressed:text-background', FOCUS_RING)}>Cracks</button> : null}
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
          onSection={(next) => change(updateSection(content, page.id, next))}
          piece={piece}
          onPiece={setPiece}
          stone={selected === 'cracks' && mended && mode === 'edit' && viewport === 'desktop' ? stone : undefined}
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
 * Studio's Website workbench: Structure, Canvas and Inspector over one whole website, and a toolbar
 * that names the version on screen and the live one apart. It opens on the newest version, or the
 * live one when nothing is newer; the first save makes a version of it. With no website at all it
 * offers to create one. Opening it, its history or a preview never creates a version.
 */
export function WebsiteWorkbench({ organizationId, timezone = 'UTC', hasWebsite, frame, working, published, mayPublish = true, project = null, shares = [], origin = '', history, forms, siteTemplates, pageTemplates, sectionPatterns, initialPanel = null, compositionTemplates = null }: {
  organizationId: string;
  /** The business's time zone, for every date shown. */
  timezone?: string;
  hasWebsite: boolean;
  frame: WebsiteFrame | null;
  forms: FormOption[];
  working: EditorRevision | null;
  published: EditorRevision | null;
  /** Whether this person may put a version live; otherwise they send it for review. */
  mayPublish?: boolean;
  project?: ClientProject | null;
  shares?: readonly SiteShare[];
  origin?: string;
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
  const version = working ?? published;
  if (!version) return <CreateWebsite organizationId={organizationId} templates={siteTemplates} />;
  return (
    <Editor
      key={project?.siteId ?? 'own'}
      organizationId={organizationId} timezone={timezone} frame={frame} version={version} mayPublish={mayPublish} published={published} project={project} shares={shares} origin={origin} history={history} forms={forms}
      pageTemplates={pageTemplates} sectionPatterns={sectionPatterns} historyOpen={initialPanel === 'history'}
      compositionTemplates={compositionTemplates}
    />
  );
}
