'use client';

import {
  Children,
  isValidElement,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, Maximize2, Minimize2, XIcon } from 'lucide-react';
import { Slot } from 'radix-ui';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { cx, FOCUS_RING } from '../class-names';
import { Button } from '../controls/button';
import { DRAWER_BODY, DRAWER_FOOTER, DRAWER_HEADER, DRAWER_ICON_BUTTON } from '../layout/workspace-geometry';
import type { DrawerPhonePresentation, DrawerSize } from './drawer-geometry';
import { useWorkspaceRail } from './workspace-right-rail';

/**
 * The one drawer a page opens — a create or edit form, a record inspector, a Configure panel. It
 * replaces the modal `Sheet` for page work: nothing dims or blurs, the page stays usable beside it,
 * and it docks full height beneath the workspace header, next to the page (`PagePanel` owns where;
 * the compact header band comes from `workspace-geometry.ts`). The API mirrors `Sheet`'s so an owner
 * keeps its own `open` state, form and context; only the surface differs.
 *
 * Content is portalled into the host's slot, so it is written by its owner and survives Agent and
 * layout changes. Independent drawers stack: the newest shows, and closing it reveals the one
 * beneath. A drawer that goes deeper — settings, then one calendar, then its synchronization — uses
 * its own **views** (`PageDrawerView`) instead: one drawer, a Back control, and earlier views kept
 * as they were.
 *
 * **Anatomy.** A header band (Back, title, compact status, contextual actions, Expand, Close), an
 * optional navigation band (tabs, or the path through views), a body that alone scrolls, and an
 * optional footer whose actions stay in reach. An unused region takes no space.
 *
 * **Size.** A drawer asks for a `size` (compact, standard, wide or expanded) and may let the person
 * resize it (`resizable`) or expand it over the content area (`expandable`); the rail host decides
 * what fits (`drawer-geometry.ts`), docking beside the page while the page stays usable and
 * overlaying it otherwise. Changing size never remounts the content.
 *
 * **Unsaved changes are opt-in, per form.** An editing form inside a drawer reports whether it holds
 * unsaved input with `usePageDrawerUnsavedChanges(dirty)`. Each form is tracked on its own, so a
 * clean or departing form never clears another's changes. While any form is changed, the close
 * button, Escape, a `PageDrawerClose` (Cancel), `usePageDrawerClose()`, switching support modes and
 * pressing an open mode's trigger ask before discarding; Back asks only about the view it leaves. An
 * owner setting `open` to false itself — after a successful save — is deliberate and is never asked
 * about. Navigation away from the page is not intercepted here: in-page links, browser Back and the
 * workspace switcher are outside the drawer's reach.
 */

type Leave = { kind: 'close' | 'back'; proceed: () => void };
type Guard = { dirty: boolean; view: string | null };

type DrawerContextValue = {
  id: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  titleId: string;
  /** Leave unless an editing form reports unsaved input, in which case ask first. Closes by default. */
  requestClose: (proceed?: () => void) => void;
  /** Leave the given views unless one of their forms reports unsaved input, in which case ask first. */
  requestLeave: (views: readonly string[], proceed: () => void) => void;
  /** The leave waiting on the discard confirmation, if it is showing. */
  leaving: Leave | null;
  cancelLeave: () => void;
  /** True while at least one form in this drawer has opted in to the unsaved-change contract. */
  guarded: boolean;
  register: (token: object, view: string | null, dirty: boolean) => () => void;
  setDirty: (token: object, dirty: boolean) => void;
  /** What had focus when the confirmation was asked for — it has no trigger of its own to return to. */
  returnFocus: { readonly current: HTMLElement | null };
  expandable: boolean;
  expanded: boolean;
  setExpanded: (expanded: boolean) => void;
  /** The views asked for, outermost first; the content resolves them against the views it declares. */
  path: readonly string[];
  setPath: (path: readonly string[]) => void;
};

const DrawerContext = createContext<DrawerContextValue | null>(null);
/** The view a form sits in, so Back asks only about the view it leaves. */
const ViewContext = createContext<string | null>(null);

function useDrawer() {
  const context = useContext(DrawerContext);
  if (!context) throw new Error('A page drawer part must sit inside <PageDrawer>.');
  return context;
}

const asPath = (view: string | readonly string[] | undefined): readonly string[] => (view === undefined ? [] : typeof view === 'string' ? [view] : view);

export function PageDrawer({
  open: controlledOpen,
  onOpenChange,
  size = 'standard',
  resizable = false,
  expandable = false,
  phone = 'sheet',
  widthKey,
  initialView,
  children,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The width this drawer prefers; the rail host gives it what fits. Standard is the default. */
  size?: DrawerSize;
  /** Lets the person drag its leading edge, or step it by keyboard, on a tablet or desktop. */
  resizable?: boolean;
  /** Offers Expand in the header: over the content area on a desktop or tablet, fullscreen on a phone. */
  expandable?: boolean;
  /** On a phone, a sheet from the bottom (default), or the whole area between the header and the phone bar. */
  phone?: DrawerPhonePresentation;
  /** Remembers a resized width for this kind of drawer in this browser. */
  widthKey?: string;
  /** Opens at this view (or this path of views); Back leads to the first declared view. */
  initialView?: string | readonly string[];
  children: ReactNode;
}) {
  const id = useId();
  const titleId = useId();
  const { openPage, closePage, pagePresentations, expandPage, layout } = useWorkspaceRail();
  // A phone's fullscreen drawer already fills the area Expand would give it.
  const offersExpand = expandable && !(layout === 'phone' && phone === 'fullscreen');
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const [leaveRequested, setLeaving] = useState<Leave | null>(null);
  // A confirmation belongs to one open drawer; an owner closing it any other way also ends it.
  const leaving = open ? leaveRequested : null;
  const guards = useRef(new Map<object, Guard>());
  const [guardCount, setGuardCount] = useState(0);
  const returnFocus = useRef<HTMLElement | null>(null);
  const initialKey = asPath(initialView).join('\u0000');
  const [path, setPath] = useState<readonly string[]>(() => asPath(initialView));
  // Each opening starts at the view it was asked for.
  useEffect(() => {
    if (!open) setPath(initialKey ? initialKey.split('\u0000') : []);
  }, [open, initialKey]);

  const setOpen = useCallback(
    (next: boolean) => {
      setLeaving(null);
      if (controlledOpen === undefined) setOwnOpen(next);
      onOpenChange?.(next);
    },
    [controlledOpen, onOpenChange],
  );

  const ask = useCallback((leave: Leave) => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setLeaving(leave);
  }, []);

  const changed = useCallback((views?: readonly string[]) => {
    for (const guard of guards.current.values()) {
      if (guard.dirty && (!views || views.includes(guard.view ?? ''))) return true;
    }
    return false;
  }, []);

  const requestClose = useCallback((proceed?: () => void) => {
    const leave = proceed ?? (() => setOpen(false));
    if (!changed()) leave();
    else ask({ kind: 'close', proceed: leave });
  }, [ask, changed, setOpen]);

  const requestLeave = useCallback((views: readonly string[], proceed: () => void) => {
    if (!changed(views)) proceed();
    else ask({ kind: 'back', proceed });
  }, [ask, changed]);

  const register = useCallback((token: object, view: string | null, dirty: boolean) => {
    guards.current.set(token, { dirty, view });
    setGuardCount(guards.current.size);
    return () => {
      // Only this form's own entry goes: unmounting one form never clears another's changes.
      guards.current.delete(token);
      setGuardCount(guards.current.size);
    };
  }, []);

  const setDirty = useCallback((token: object, dirty: boolean) => {
    const guard = guards.current.get(token);
    if (guard) guard.dirty = dirty;
  }, []);

  const request = useRef({ size, resizable, phone, widthKey });
  request.current = { size, resizable, phone, widthKey };
  useEffect(() => {
    if (!open) return;
    openPage(id, request.current);
    return () => closePage(id);
  }, [open, id, openPage, closePage]);

  const expanded = pagePresentations[id]?.expanded ?? false;
  const setExpanded = useCallback((next: boolean) => expandPage(id, next), [expandPage, id]);

  const value = useMemo<DrawerContextValue>(() => ({
    id, open, setOpen, titleId, requestClose, requestLeave, leaving, cancelLeave: () => setLeaving(null), guarded: guardCount > 0,
    register, setDirty, returnFocus, expandable: offersExpand, expanded, setExpanded, path, setPath,
  }), [id, open, setOpen, titleId, requestClose, requestLeave, leaving, guardCount, register, setDirty, offersExpand, expanded, setExpanded, path]);

  return <DrawerContext.Provider value={value}>{children}</DrawerContext.Provider>;
}

/**
 * Opt an editing form in to the drawer's unsaved-change contract. `dirty` is whether the form now
 * differs from what it opened with. Each form is its own entry: saving, cleaning or unmounting one
 * form leaves every other form's changes protected. Outside a `PageDrawer` it does nothing, so a
 * form can be reused on a full page unchanged.
 */
export function usePageDrawerUnsavedChanges(dirty: boolean) {
  const drawer = useContext(DrawerContext);
  const view = useContext(ViewContext);
  const [token] = useState(() => ({}));
  const latest = useRef(dirty);
  latest.current = dirty;
  const register = drawer?.register;
  const setDirty = drawer?.setDirty;
  useEffect(() => {
    if (!register) return;
    return register(token, view, latest.current);
  }, [register, token, view]);
  useEffect(() => {
    setDirty?.(token, dirty);
  }, [setDirty, token, dirty]);
}

/** A close request that respects unsaved changes — for an owner's own Cancel or Done control. */
export function usePageDrawerClose() {
  const { requestClose } = useDrawer();
  return useCallback(() => requestClose(), [requestClose]);
}

/**
 * For a host that replaces this drawer with another (the support rail switching modes): `proceed`
 * runs at once when nothing is unsaved, and otherwise only after the person discards.
 */
export function usePageDrawerLeave() {
  return useDrawer().requestClose;
}

export function PageDrawerTrigger({ children, ...props }: ComponentProps<'button'> & { asChild?: boolean }) {
  const { open, setOpen } = useDrawer();
  const { asChild, ...rest } = props;
  const Component = asChild ? Slot.Root : 'button';
  return (
    <Component
      type={asChild ? undefined : 'button'}
      aria-expanded={open}
      {...rest}
      onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
        rest.onClick?.(event);
        if (!event.defaultPrevented) setOpen(true);
      }}
    >
      {children}
    </Component>
  );
}

export function PageDrawerClose({ children, ...props }: ComponentProps<'button'> & { asChild?: boolean }) {
  const { requestClose } = useDrawer();
  const { asChild, ...rest } = props;
  const Component = asChild ? Slot.Root : 'button';
  return (
    <Component
      type={asChild ? undefined : 'button'}
      {...rest}
      onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
        rest.onClick?.(event);
        if (!event.defaultPrevented) requestClose();
      }}
    >
      {children}
    </Component>
  );
}

// ---------------------------------------------------------------------------------------------
// Views

type ViewProps = {
  /** Names the view for `usePageDrawerViews().push` and `initialView`. */
  name: string;
  /** The header's title while this view shows; also its step in the path. */
  title: ReactNode;
  /** A compact state beside the title: a pill, a count. */
  status?: ReactNode;
  /** Header actions for this view, before Expand and Close. */
  actions?: ReactNode;
  /** Tabs or another navigation band for this view, under the header. */
  navigation?: ReactNode;
  /** This view's persistent actions. */
  footer?: ReactNode;
  /** `none` for a contained full-width surface such as a preview. */
  padding?: 'standard' | 'none';
  children: ReactNode;
};

/**
 * One level of a drawer that goes deeper. Declare every view as a direct child of
 * `PageDrawerContent`; the first is where the drawer starts unless `initialView` says otherwise.
 * Views on the path stay mounted while a deeper one shows, so their forms, selection and scroll
 * are as they were on Back; a view off the path is not rendered.
 */
export function PageDrawerView(_props: ViewProps): ReactNode {
  // Rendered by `PageDrawerContent`, which reads these props; never on its own.
  return null;
}

type ViewsContextValue = {
  /** The views on screen, outermost first; the last one shows. */
  path: readonly string[];
  view: string | null;
  depth: number;
  /** Go one level deeper. */
  push: (view: string) => void;
  /** Return one level, asking first if the view being left holds unsaved input. */
  back: () => void;
  /** Return to the level at `depth` (0 is the first view). */
  goTo: (depth: number) => void;
};

const ViewsContext = createContext<ViewsContextValue | null>(null);

/** Moves between a drawer's views from inside it. */
export function usePageDrawerViews() {
  const views = useContext(ViewsContext);
  if (!views) throw new Error('usePageDrawerViews must sit inside a PageDrawerContent with PageDrawerView children.');
  return views;
}

// ---------------------------------------------------------------------------------------------
// Content

const FOCUSABLE_FIELD = '[data-autofocus], input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea:not(:disabled)';

export function PageDrawerContent({ className, children }: { className?: string; children: ReactNode }) {
  const drawer = useDrawer();
  const { id, open, setOpen, titleId, requestClose, requestLeave, leaving, cancelLeave, guarded, returnFocus, path: askedPath, setPath } = drawer;
  const { pageSlot, pageStack, showPage } = useWorkspaceRail();
  const ref = useRef<HTMLDivElement>(null);
  const discarding = useRef(false);
  const visible = pageStack[pageStack.length - 1] === id;

  const parts = Children.toArray(children);
  const views = parts.filter((part): part is ReactElement<ViewProps> => isValidElement(part) && part.type === PageDrawerView);
  const names = views.map((view) => view.props.name);
  const root = names[0];
  // The asked-for path, kept to declared views and always starting at the first one.
  const path = root ? [root, ...askedPath.filter((name, index) => names.includes(name) && !(index === 0 && name === root))] : [];
  const top = path[path.length - 1] ?? null;
  const pathKey = path.join('\u0000');

  // Where each view was when a deeper one opened over it, to put scroll and focus back on Back.
  const bodies = useRef(new Map<string, HTMLElement>());
  const memory = useRef(new Map<string, { scrollTop: number; focus: HTMLElement | null }>());
  const previousPath = useRef<readonly string[]>(path);

  const moveTo = useCallback((next: readonly string[]) => {
    const current = path[path.length - 1];
    const body = current ? bodies.current.get(current) : undefined;
    if (current && next.length > path.length) {
      memory.current.set(current, { scrollTop: body?.scrollTop ?? 0, focus: document.activeElement instanceof HTMLElement ? document.activeElement : null });
    }
    setPath(next);
    // `path` is derived each render; its key is enough to keep this current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathKey, setPath]);

  const viewsValue = useMemo<ViewsContextValue | null>(() => {
    if (!root) return null;
    const goTo = (depth: number) => {
      if (depth < 0 || depth >= path.length - 1) return;
      requestLeave(path.slice(depth + 1), () => moveTo(path.slice(0, depth + 1)));
    };
    return {
      path,
      view: top,
      depth: path.length - 1,
      push: (view: string) => { if (names.includes(view) && view !== top) moveTo([...path.filter((name) => name !== view), view]); },
      back: () => goTo(path.length - 2),
      goTo,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathKey, names.join('\u0000'), moveTo, requestLeave]);

  // Deeper: focus the new view's first field, or its title. Back: restore scroll, then focus.
  useLayoutEffect(() => {
    const before = previousPath.current;
    previousPath.current = path;
    if (!top || before.join('\u0000') === pathKey) return;
    for (const name of memory.current.keys()) if (!path.includes(name)) memory.current.delete(name);
    const body = bodies.current.get(top);
    if (path.length < before.length) {
      const remembered = memory.current.get(top);
      if (body && remembered) body.scrollTop = remembered.scrollTop;
      memory.current.delete(top);
      const target = remembered?.focus?.isConnected && ref.current?.contains(remembered.focus) ? remembered.focus : document.getElementById(titleId);
      target?.focus();
    } else {
      const field = body?.querySelector<HTMLElement>(FOCUSABLE_FIELD);
      (field ?? document.getElementById(titleId))?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathKey]);

  // Focus moves in when the drawer opens and back to what opened it when it closes.
  useEffect(() => {
    if (!open || !pageSlot || !visible) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const scope = (top ? bodies.current.get(top) : null) ?? ref.current;
    const firstControl = scope?.querySelector<HTMLElement>(FOCUSABLE_FIELD);
    (firstControl ?? ref.current)?.focus();
    return () => previous?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, pageSlot, visible]);

  // An editing form that has opted in also keeps Escape working when a submit has left focus on
  // the page body (a disabled pending button drops it there). Only the topmost shown drawer
  // listens, and only for a key pressed on the body itself, so a dialog, popover or the page
  // keeps its own Escape.
  useEffect(() => {
    if (!open || !visible || !showPage || !guarded || leaving) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target !== document.body) return;
      requestClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, visible, showPage, guarded, leaving, requestClose]);

  // The leave the confirmation is about, kept after it closes so Discard can still carry it out.
  const pendingLeave = useRef<Leave | null>(null);
  if (leaving) pendingLeave.current = leaving;

  if (!open || !pageSlot) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.stopPropagation();
      if (!leaving) requestClose();
    }
  };

  // Discarding closes the confirmation first and leaves only once it has gone, so the modal
  // confirmation releases the page (focus trap, pointer lock) before the drawer or view unmounts
  // and focus moves on.
  const discard = () => {
    discarding.current = true;
    cancelLeave();
  };

  let layout: ReactNode;
  if (root && viewsValue) {
    const active = views.find((view) => view.props.name === top)!;
    const back = path.length > 1 ? (
      <HeaderIconButton label={`Back to ${plainTitle(views.find((view) => view.props.name === path[path.length - 2])?.props.title) ?? 'previous view'}`} tooltip="Back" onClick={viewsValue.back}>
        <ChevronLeft aria-hidden className="size-4" />
      </HeaderIconButton>
    ) : null;
    const trail = path.length > 2 ? (
      <nav aria-label="Panel path" className="min-w-0">
        <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-muted">
          {path.slice(0, -1).map((name, depth) => (
            <li key={name} className="flex min-w-0 items-center gap-1">
              <button type="button" onClick={() => viewsValue.goTo(depth)} className={cx('min-w-0 truncate rounded hover:text-foreground hover:underline', FOCUS_RING)}>
                {views.find((view) => view.props.name === name)?.props.title}
              </button>
              <span aria-hidden>/</span>
            </li>
          ))}
        </ol>
      </nav>
    ) : null;
    const navigation = active.props.navigation || trail ? <>{trail}{active.props.navigation}</> : null;
    layout = (
      <ViewsContext.Provider value={viewsValue}>
        <DrawerChrome navigation={navigation}>
          <HeaderBar back={back} status={active.props.status} actions={active.props.actions}>
            <h2 id={titleId} tabIndex={-1} className="truncate text-base font-medium text-foreground outline-none">{active.props.title}</h2>
          </HeaderBar>
        </DrawerChrome>
        {views.filter((view) => path.includes(view.props.name)).map((view) => {
          const shown = view.props.name === top;
          return (
            <ViewContext.Provider key={view.props.name} value={view.props.name}>
              <div data-drawer-view={view.props.name} hidden={!shown} className={cx('flex min-h-0 min-w-0 flex-1 flex-col', shown ? undefined : 'hidden')}>
                <PageDrawerBody
                  ref={(element: HTMLDivElement | null) => { if (element) bodies.current.set(view.props.name, element); else bodies.current.delete(view.props.name); }}
                  padding={view.props.padding}
                  className="space-y-(--page-gap)"
                >
                  {view.props.children}
                </PageDrawerBody>
                {view.props.footer ? <PageDrawerFooter>{view.props.footer}</PageDrawerFooter> : null}
              </div>
            </ViewContext.Provider>
          );
        })}
      </ViewsContext.Provider>
    );
  } else {
    layout = drawerLayout(parts);
  }

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      hidden={!visible}
      onKeyDown={onKeyDown}
      tabIndex={-1}
      data-page-drawer=""
      className={cx('relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden text-sm', visible ? undefined : 'hidden', className)}
    >
      {layout}
      {guarded ? (
        <Dialog open={leaving !== null} onOpenChange={(next) => { if (!next) cancelLeave(); }}>
          <DialogContent
            showCloseButton={false}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const leave = pendingLeave.current;
              pendingLeave.current = null;
              if (discarding.current) {
                discarding.current = false;
                leave?.proceed();
                return;
              }
              const target = returnFocus.current;
              (target?.isConnected && ref.current?.contains(target) ? target : ref.current)?.focus();
            }}
          >
            <DialogHeader>
              <DialogTitle>Discard unsaved changes?</DialogTitle>
              <DialogDescription>
                {(leaving ?? pendingLeave.current)?.kind === 'back'
                  ? 'Your changes here have not been saved. Discarding goes back and keeps everything as it was.'
                  : 'Your changes in this panel have not been saved. Discarding closes it and keeps everything as it was.'}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" tone="secondary" size="small">Keep editing</Button>
              </DialogClose>
              <Button type="button" tone="danger" size="small" onClick={discard}>Discard changes</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </div>,
    pageSlot,
  );
}

/** A view title as plain text, for the Back control's accessible name. */
function plainTitle(title: ReactNode): string | null {
  return typeof title === 'string' || typeof title === 'number' ? String(title) : null;
}

// ---------------------------------------------------------------------------------------------
// Regions

/** The header band and, when there is one, the navigation band: one block, one divider beneath it. */
function DrawerChrome({ navigation, children }: { navigation?: ReactNode; children: ReactNode }) {
  return (
    <div data-drawer-chrome="" className="z-10 flex shrink-0 flex-col border-b border-border bg-surface">
      {children}
      {navigation ? <div data-drawer-navigation="" className="flex min-w-0 flex-col gap-2 px-4 pb-2">{navigation}</div> : null}
    </div>
  );
}

function HeaderIconButton({ label, tooltip, onClick, pressed, children }: { label: string; tooltip: string; onClick: () => void; pressed?: boolean; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={pressed}
          onClick={onClick}
          className={cx('flex shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-foreground', DRAWER_ICON_BUTTON, FOCUS_RING)}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The header row every drawer shares: Back when there is somewhere to go back to, the title area,
 * contextual actions, Expand where offered, and Close at the far right.
 */
function HeaderBar({ back, status, actions, inline = false, className, children }: { back?: ReactNode; status?: ReactNode; actions?: ReactNode; inline?: boolean; className?: string; children?: ReactNode }) {
  const { requestClose, expandable, expanded, setExpanded } = useDrawer();
  return (
    <TooltipProvider delayDuration={300}>
      <div data-drawer-header="" className={cx('flex items-center gap-2', DRAWER_HEADER, back ? 'pl-2' : undefined, className)}>
        {back}
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div className={cx('min-w-0', inline ? 'flex flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1' : 'flex flex-col justify-center gap-0.5')}>{children}</div>
          {status ? <div data-drawer-status="" className="flex shrink-0 items-center">{status}</div> : null}
        </div>
        {/* The trailing controls sit as one tight group: contextual actions, Expand, then Close at the edge. */}
        <div data-drawer-controls="" className="flex shrink-0 items-center gap-1">
          {actions ? <div data-drawer-actions="" className="flex items-center gap-1">{actions}</div> : null}
          {expandable ? (
            <HeaderIconButton label={expanded ? 'Restore panel size' : 'Expand panel'} tooltip={expanded ? 'Restore' : 'Expand'} pressed={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? <Minimize2 aria-hidden className="size-4" /> : <Maximize2 aria-hidden className="size-4" />}
            </HeaderIconButton>
          ) : null}
          <HeaderIconButton label="Close" tooltip="Close" onClick={() => requestClose()}>
            <XIcon aria-hidden className="size-4" />
          </HeaderIconButton>
        </div>
      </div>
    </TooltipProvider>
  );
}

export function PageDrawerHeader({
  inline = false,
  status,
  actions,
  className,
  children,
}: {
  /** Puts a title and one secondary element on a single row; otherwise they stack. */
  inline?: boolean;
  /** A compact state beside the title: a pill, a count. */
  status?: ReactNode;
  /** Contextual actions, before Expand and Close. */
  actions?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return <HeaderBar inline={inline} status={status} actions={actions} className={className}>{children}</HeaderBar>;
}

/** Tabs or another navigation band under the header, outside the scrolling body. */
export function PageDrawerNavigation({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function PageDrawerFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div data-drawer-footer="" className={cx('flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-surface', DRAWER_FOOTER, className)} {...props} />;
}

/**
 * A footer's actions in the shared order (inside `PageDrawerFooter`, or a view's `footer`):
 * `utility` actions about the drawer itself at the leading edge; the task's `secondary` actions,
 * then its one `primary`, grouped at the trailing edge, so the primary always ends the row. In a
 * phone-narrow drawer each action fills its share of the width (secondary and primary side by side
 * when both fit, stacked when they do not) rather than sitting small at one edge.
 */
export function PageDrawerActions({ utility, secondary, primary }: { utility?: ReactNode; secondary?: ReactNode; primary?: ReactNode }) {
  return (
    <div data-drawer-footer-actions="" className="@container w-full">
      <div className="flex flex-col gap-2 @sm:flex-row @sm:flex-wrap @sm:items-center">
        {utility ? <div data-footer-utility="" className="flex flex-col gap-2 *:w-full @sm:flex-row @sm:items-center @sm:*:w-auto">{utility}</div> : null}
        <div data-footer-task="" className="flex flex-col gap-2 *:w-full @xs:grid @xs:auto-cols-fr @xs:grid-flow-col @sm:ml-auto @sm:flex @sm:flex-row @sm:items-center @sm:*:w-auto">
          {secondary}
          {primary}
        </div>
      </div>
    </div>
  );
}

/** The body owns gutters and scrolling; header, navigation and actions stay visible. */
export function PageDrawerBody({ className, padding = 'standard', ...props }: ComponentProps<'div'> & { padding?: 'standard' | 'none' }) {
  return (
    <div
      data-drawer-body=""
      data-scrollbar="slim"
      {...props}
      className={cx('min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain', padding === 'standard' && DRAWER_BODY, className)}
    />
  );
}

function drawerLayout(parts: ReturnType<typeof Children.toArray>) {
  const isPart = (part: ReactNode, type: unknown) => isValidElement(part) && part.type === type;
  const header = parts.filter((part) => isPart(part, PageDrawerHeader));
  const navigation = parts.filter((part) => isPart(part, PageDrawerNavigation));
  const footer = parts.filter((part) => isPart(part, PageDrawerFooter));
  const body = parts.filter((part) => !isPart(part, PageDrawerHeader) && !isPart(part, PageDrawerFooter) && !isPart(part, PageDrawerNavigation));
  return (
    <>
      {/* A drawer that names no header still gets its Close control. */}
      <DrawerChrome navigation={navigation.length ? navigation : null}>{header.length ? header : <HeaderBar />}</DrawerChrome>
      {body.some((part) => isPart(part, PageDrawerBody)) ? body : <PageDrawerBody className="space-y-(--page-gap)">{body}</PageDrawerBody>}
      {footer}
    </>
  );
}

export function PageDrawerTitle({ className, ...props }: ComponentProps<'h2'>) {
  const { titleId } = useDrawer();
  return (
    <h2
      id={titleId}
      className={cx('min-w-0 truncate text-base font-medium text-foreground', className)}
      {...props}
    />
  );
}

export function PageDrawerDescription({ className, ...props }: ComponentProps<'p'>) {
  return <p className={cx('text-sm text-muted', className)} {...props} />;
}
