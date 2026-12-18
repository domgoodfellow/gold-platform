'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { BarChart3, Bot, ChevronLeft, History, Settings, X, type LucideIcon } from 'lucide-react';
import { DrawerHeaderBar, HeaderIconButton } from './drawer-header';
import { Button } from '@/components/controls/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { VisualPortalScope } from '@/components/ui/visual-scope';
import { cx, FOCUS_RING } from '@/components/class-names';
import { HEADER_HEIGHT_STYLE, MOBILE_NAV_HEIGHT_STYLE } from '../layout/workspace-geometry';
import { sidebarCollapseGain, useOptionalSidebar } from '@/components/ui/sidebar';
import { useShellLayout } from '../layout/shell-layout-context';
import { keyboardInset, preferredDrawerWidth, resolveDrawerGeometry, shouldCollapseSidebar, supportedDrawerWidth, type DrawerPhonePresentation, type DrawerSize, type RailLayout } from './drawer-geometry';
import { ResizeHandle } from './resize-handle';

/**
 * Agent, page support and organization history share one panel owner with independent state:
 *
 * - **Agent** is workspace-scoped and always the outermost right panel. Its header is the
 *   workspace header's band.
 * - **The page-support rail** is page-scoped: one of Activity, Insights or Configure (a
 *   `SupportMode`), and every create/edit form a page opens. It sits between the page and Agent,
 *   beneath the workspace header, and its header aligns with the page's (`workspace-geometry.ts`).
 *   Its content is written by whoever opened it (`PageDrawer`) and portalled into the one slot
 *   `PagePanel` exposes, so it keeps its owner's state and context. **One mode is open at a time**:
 *   `supportMode` is a single value, so choosing another mode replaces the open one in the same
 *   footprint instead of stacking a second drawer.
 *
 * Global Activity is supplied by the organization shell and never registers as page support.
 * It shares the secondary footprint, floats over the page, and uses last-opened arbitration
 * with Agent. Hidden page drafts stay mounted.
 *
 * Agent is modal only on phones. Page-support and Global Activity panels remain nonmodal.
 */

const AGENT_MIN_WIDTH = 320;
const AGENT_MAX_WIDTH = 600;
const AGENT_DEFAULT_WIDTH = 380;
const AGENT_WIDTH_STORAGE_KEY = 'gold.workspace-rail.width';
/**
 * A page drawer's remembered width: per account (the shell's one-way digest, never the id or an
 * email) and per kind of drawer (`PageDrawer widthKey`), in this browser only, like Agent's width.
 */
const PAGE_WIDTH_STORAGE_PREFIX = 'gold.page-drawer.width.v1.';
/** A stable, semantic drawer key such as `finance.invoice.preview`: never a title or a record id. */
const WIDTH_KEY = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;

function widthStorageKey(request: PageDrawerRequest, scope: string | null | undefined): string | null {
  if (!request.resizable || !request.widthKey || !scope || !WIDTH_KEY.test(request.widthKey)) return null;
  return `${PAGE_WIDTH_STORAGE_PREFIX}${scope}.${request.widthKey}`;
}

/**
 * Four layouts by viewport width. `wide` docks both panels beside the page; `docked` docks one
 * (the one opened last, when both are open); `overlay` floats one over the page from the right;
 * `phone` makes Agent fullscreen while page-support panels float from the bottom.
 */
const WIDE_BREAKPOINT = 1720;
const DOCK_BREAKPOINT = 1280;
const TABLET_BREAKPOINT = 768;

function computeLayout(): RailLayout {
  if (window.innerWidth >= WIDE_BREAKPOINT) return 'wide';
  if (window.innerWidth >= DOCK_BREAKPOINT) return 'docked';
  if (window.innerWidth >= TABLET_BREAKPOINT) return 'overlay';
  return 'phone';
}

function subscribeToLayout(onChange: () => void) {
  const queries = [WIDE_BREAKPOINT, DOCK_BREAKPOINT, TABLET_BREAKPOINT].map((width) =>
    window.matchMedia(`(min-width: ${width}px)`),
  );
  for (const query of queries) query.addEventListener('change', onChange);
  return () => {
    for (const query of queries) query.removeEventListener('change', onChange);
  };
}

function useRailLayout(): RailLayout {
  return useSyncExternalStore(subscribeToLayout, computeLayout, () => 'phone');
}

function readStoredWidth(): number {
  if (typeof window === 'undefined') return AGENT_DEFAULT_WIDTH;
  try {
    const raw = window.localStorage.getItem(AGENT_WIDTH_STORAGE_KEY);
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed)) return Math.min(AGENT_MAX_WIDTH, Math.max(AGENT_MIN_WIDTH, parsed));
  } catch {
    // Convenience-only persistence — a blocked or private store just falls back to the default.
  }
  return AGENT_DEFAULT_WIDTH;
}

/** The width this person last gave this kind of drawer here, or null for its preferred size (nothing usable stored). */
function readRememberedWidth(request: PageDrawerRequest, scope: string | null | undefined): number | null {
  const key = widthStorageKey(request, scope);
  if (!key || typeof window === 'undefined') return null;
  try {
    return supportedDrawerWidth(window.localStorage.getItem(key));
  } catch {
    return null;
  }
}

function rememberWidth(request: PageDrawerRequest, width: number | null, scope: string | null | undefined) {
  const key = widthStorageKey(request, scope);
  if (!key) return;
  try {
    const usable = supportedDrawerWidth(width);
    // Restoring the preferred size forgets the choice rather than storing today's preferred number.
    if (usable === null || usable === preferredDrawerWidth(request.size)) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, String(usable));
  } catch {
    // Convenience only, as Agent's width is.
  }
}

type Panel = 'agent' | 'page' | 'activity';

/** What the page-support rail can show, in the order a page header offers it. */
export const SUPPORT_MODES = ['activity', 'insights', 'configure'] as const;
export type SupportMode = (typeof SUPPORT_MODES)[number];

const SUPPORT_MODE_LABELS: Record<SupportMode, { label: string; icon: LucideIcon }> = {
  activity: { label: 'Activity', icon: History },
  insights: { label: 'Insights', icon: BarChart3 },
  configure: { label: 'Settings', icon: Settings },
};

/**
 * A contextual narrowing of global Activity, opened from a record or a business area (ADR-064,
 * preview). `label` names it in the panel; the rest is passed to the Activity read, which validates it.
 */
export type ActivityFilter = { label: string; entity?: { type: string; id: string }; area?: string; scope?: 'customers' };

/** What an open page drawer asks of the rail host (`PageDrawer`'s presentation props). */
export type PageDrawerRequest = {
  size: DrawerSize;
  resizable: boolean;
  phone: DrawerPhonePresentation;
  /** Remembers the width the person chose for this kind of drawer, in this browser. */
  widthKey?: string;
};

/** One open page drawer's presentation: what it asked for, and what the person has done to it while open. */
type PagePresentation = { request: PageDrawerRequest; width: number | null; expanded: boolean };

/**
 * Asks an open support mode's drawer to let go before the rail shows another mode (or none): it
 * runs `proceed` at once when nothing is unsaved, and otherwise after the person discards.
 */
type SupportGuard = (proceed: () => void) => void;

type RailContextValue = {
  layout: RailLayout;
  organizationActivity?: ReactNode;
  activityOpen: boolean;
  showActivity: boolean;
  activityPanelId: string;
  /** The current narrowing of global Activity; null for everything this person may see. */
  activityFilter: ActivityFilter | null;
  activityContext: ActivityFilter | null;
  registerActivityContext: (filter: ActivityFilter) => () => void;
  /** Opens global Activity narrowed to `filter`, or cleared when it is null; the header control opens it unfiltered. */
  openActivity: (filter: ActivityFilter | null) => void;
  toggleActivity: () => void;
  closeActivity: () => void;
  agentOpen: boolean;
  toggleAgent: () => void;
  openAgent: (returnFocus?: HTMLElement | null) => void;
  agentReturnFocus: RefObject<HTMLElement | null>;
  /** Opens the Agent with a prompt to edit and send; `newChat` starts it in a new conversation. */
  launchAgent: (prompt: string, options?: { newChat?: boolean }) => void;
  agentLaunch: { id: number; prompt: string; newChat?: boolean } | null;
  closeAgent: () => void;
  /** The one open page-support mode, or null. Never two. */
  supportMode: SupportMode | null;
  setSupportMode: (mode: SupportMode | null | ((current: SupportMode | null) => SupportMode | null)) => void;
  /** Press a support trigger: the open mode's drawer may ask before it is closed or replaced. */
  toggleSupport: (mode: SupportMode) => void;
  /** Lets the open mode's drawer protect unsaved input from `toggleSupport`. */
  registerSupportGuard: (mode: SupportMode, guard: SupportGuard) => () => void;
  agent: ReactNode | null;
  registerAgent: (content: ReactNode | null) => void;
  agentWidth: number;
  setAgentWidth: (width: number) => void;
  pageSlot: HTMLElement | null;
  setPageSlot: (element: HTMLElement | null) => void;
  /** Independent drawers, newest last; only the newest shows. A drawer's own views are not here. */
  pageStack: string[];
  openPage: (id: string, request?: PageDrawerRequest) => void;
  closePage: (id: string) => void;
  /** Each open drawer's presentation, by drawer id. */
  pagePresentations: Readonly<Record<string, PagePresentation>>;
  /** The width the person dragged a drawer to; null restores its preferred size. */
  resizePage: (id: string, width: number | null, remember?: boolean) => void;
  expandPage: (id: string, expanded: boolean) => void;
  /** True while the shown drawer covers the working page (expanded, or fullscreen on a phone). */
  pageCovered: boolean;
  setPageCovered: (covered: boolean) => void;
  activityCovered: boolean;
  setActivityCovered: (covered: boolean) => void;
  showAgent: boolean;
  showPage: boolean;
};

const RailContext = createContext<RailContextValue | null>(null);

export function WorkspaceRailProvider({ children, organizationActivity }: { children: ReactNode; organizationActivity?: ReactNode }) {
  const layout = useRailLayout();
  const preferenceScope = useRef<string | null | undefined>(null);
  preferenceScope.current = useShellLayout().preferenceScope;
  const [agentOpen, setAgentOpen] = useState(false);
  const [agentLaunch, setAgentLaunch] = useState<{ id: number; prompt: string; newChat?: boolean } | null>(null);
  const [supportMode, setSupportMode] = useState<SupportMode | null>(null);
  const [agent, setAgent] = useState<ReactNode | null>(null);
  const [agentWidth, setAgentWidthState] = useState(readStoredWidth);
  const [pageSlot, setPageSlot] = useState<HTMLElement | null>(null);
  const [pageStack, setPageStack] = useState<string[]>([]);
  const [latest, setLatest] = useState<Panel>('page');
  const [activityOpen, setActivityOpen] = useState(false);
  const [activityFilter, setActivityFilter] = useState<ActivityFilter | null>(null);
  const [activityContext, setActivityContext] = useState<ActivityFilter | null>(null);
  const registerActivityContext = useCallback((filter: ActivityFilter) => {
    setActivityContext(filter);
    return () => setActivityContext(current => current === filter ? null : current);
  }, []);
  const [secondary, setSecondary] = useState<'page' | 'activity'>('page');
  const activityPanelId = useId();
  const activityReturnFocus = useRef<HTMLElement | null>(null);
  const closeActivity = useCallback(() => {
    setActivityOpen(false);
    activityReturnFocus.current?.focus();
  }, []);
  const toggleActivity = useCallback(() => {
    if (activityOpen && !(agentOpen && latest === 'agent') && !(pageStack.length && secondary === 'page')) {
      closeActivity();
      return;
    }
    activityReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActivityFilter(null);
    setActivityOpen(true);
    setSecondary('activity');
    setLatest('activity');
  }, [activityOpen, agentOpen, latest, pageStack.length, secondary, closeActivity]);
  const openActivity = useCallback((filter: ActivityFilter | null) => {
    if (!activityOpen) activityReturnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setActivityFilter(filter);
    setActivityOpen(true);
    setSecondary('activity');
    setLatest('activity');
  }, [activityOpen]);
  const agentReturnFocus = useRef<HTMLElement | null>(null);
  const openAgent = useCallback((returnFocus?: HTMLElement | null) => {
    agentReturnFocus.current = returnFocus ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    setAgentOpen(true);
    setLatest('agent');
  }, []);
  const launchAgent = useCallback((prompt: string, options?: { newChat?: boolean }) => {
    setAgentLaunch({ id: Date.now(), prompt: prompt.slice(0, 1900), newChat: options?.newChat });
    openAgent();
  }, [openAgent]);

  const setAgentWidth = useCallback((next: number) => {
    const clamped = Math.min(AGENT_MAX_WIDTH, Math.max(AGENT_MIN_WIDTH, next));
    setAgentWidthState(clamped);
    try {
      window.localStorage.setItem(AGENT_WIDTH_STORAGE_KEY, String(clamped));
    } catch {
      // Convenience only.
    }
  }, []);

  const registerAgent = useCallback((content: ReactNode | null) => setAgent(content), []);

  const closeAgent = useCallback(() => setAgentOpen(false), []);

  // The open mode's drawer, if it holds unsaved input, is asked before the rail closes or replaces
  // it — however many times its trigger is pressed. Read through a ref so the trigger's handler
  // always sees the mode on screen.
  const supportGuards = useRef(new Map<SupportMode, SupportGuard>());
  const currentSupport = useRef<SupportMode | null>(null);
  currentSupport.current = supportMode;
  const registerSupportGuard = useCallback((mode: SupportMode, guard: SupportGuard) => {
    supportGuards.current.set(mode, guard);
    return () => {
      if (supportGuards.current.get(mode) === guard) supportGuards.current.delete(mode);
    };
  }, []);
  const toggleSupport = useCallback((mode: SupportMode) => {
    const current = currentSupport.current;
    const next = current === mode ? null : mode;
    const guard = current ? supportGuards.current.get(current) : undefined;
    if (guard) guard(() => setSupportMode(next));
    else setSupportMode(next);
  }, []);

  const [pagePresentations, setPagePresentations] = useState<Record<string, PagePresentation>>({});
  const [pageCovered, setPageCovered] = useState(false);
  const [activityCovered, setActivityCovered] = useState(false);
  const openPage = useCallback((id: string, request?: PageDrawerRequest) => {
    setPageStack((stack) => (stack.includes(id) ? stack : [...stack, id]));
    if (request) {
      setPagePresentations((all) => {
        const existing = all[id];
        if (existing) return { ...all, [id]: { ...existing, request } };
        return { ...all, [id]: { request, width: readRememberedWidth(request, preferenceScope.current), expanded: false } };
      });
    }
    setLatest('page');
    setSecondary('page');
  }, []);
  const closePage = useCallback((id: string) => {
    setPageStack((stack) => stack.filter((entry) => entry !== id));
    // A drawer opens at its preferred (or remembered) width every time; the person's width and
    // Expand last only while it is open.
    setPagePresentations((all) => {
      if (!(id in all)) return all;
      const { [id]: _closed, ...rest } = all;
      return rest;
    });
  }, []);
  const presentationsRef = useRef(pagePresentations);
  presentationsRef.current = pagePresentations;
  const resizePage = useCallback((id: string, width: number | null, remember = false) => {
    const request = presentationsRef.current[id]?.request;
    if (remember && request) rememberWidth(request, width, preferenceScope.current);
    setPagePresentations((all) => (all[id] ? { ...all, [id]: { ...all[id], width } } : all));
  }, []);
  const expandPage = useCallback((id: string, expanded: boolean) => {
    setPagePresentations((all) => (all[id] ? { ...all, [id]: { ...all[id], expanded } } : all));
  }, []);

  const pageOpen = pageStack.length > 0;
  const sideOpen = pageOpen || activityOpen;
  const selected = activityOpen && (secondary === 'activity' || !pageOpen) ? 'activity' : 'page';
  const roomForBoth = layout === 'wide' && selected === 'page';
  const showAgent = agentOpen && (!sideOpen || roomForBoth || latest === 'agent');
  const showSecondary = sideOpen && (!agentOpen || roomForBoth || latest !== 'agent');
  const showPage = showSecondary && selected === 'page' && pageOpen;
  const showActivity = showSecondary && selected === 'activity' && activityOpen;
  const toggleAgent = useCallback(() => {
    if (showAgent) setAgentOpen(false);
    else openAgent();
  }, [showAgent, openAgent]);

  const value = useMemo<RailContextValue>(
    () => ({
      organizationActivity, activityOpen, showActivity, activityPanelId, activityFilter, activityContext, registerActivityContext, openActivity, toggleActivity, closeActivity,
      layout,
      agentOpen,
      toggleAgent,
      openAgent,
      agentReturnFocus,
      launchAgent,
      agentLaunch,
      closeAgent,
      supportMode,
      setSupportMode,
      toggleSupport,
      registerSupportGuard,
      agent,
      registerAgent,
      agentWidth,
      setAgentWidth,
      pageSlot,
      setPageSlot,
      pageStack,
      openPage,
      closePage,
      pagePresentations,
      resizePage,
      expandPage,
      pageCovered,
      setPageCovered,
      activityCovered,
      setActivityCovered,
      showAgent,
      showPage,
    }),
    [
      organizationActivity, activityOpen, showActivity, activityPanelId, activityFilter, activityContext, registerActivityContext, openActivity, toggleActivity, closeActivity,
      layout,
      agentOpen,
      toggleAgent,
      openAgent,
      closeAgent,
      supportMode,
      toggleSupport,
      registerSupportGuard,
      agent,
      registerAgent,
      agentWidth,
      setAgentWidth,
      pageSlot,
      pageStack,
      openPage,
      closePage,
      pagePresentations,
      resizePage,
      expandPage,
      pageCovered,
      activityCovered,
      showAgent,
      showPage,
      launchAgent,
      agentLaunch,
    ],
  );

  return <RailContext.Provider value={value}>{children}</RailContext.Provider>;
}

export function useWorkspaceRail() {
  const context = useContext(RailContext);
  if (!context) throw new Error('useWorkspaceRail must be used within WorkspaceRailProvider');
  return context;
}

/** The rail where there is one: content that also renders outside the shell (a preview, a test) reads it without requiring it. */
export function useOptionalWorkspaceRail() {
  return useContext(RailContext);
}

/** Registers what the Agent panel shows. Set once, near the shell root — see `AgentRailContent`. */
export function useAgentContent(content: ReactNode | null) {
  const { registerAgent } = useWorkspaceRail();
  useEffect(() => {
    registerAgent(content);
    return () => registerAgent(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content]);
}

/**
 * The workspace-global Agent control — the far-right end of `WorkspaceHeader`. Agent is scoped to
 * the workspace, never to a page, so it is never rendered by a `PageHeader`.
 */
export function AgentTrigger() {
  const { agentOpen, toggleAgent } = useWorkspaceRail();

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          tone="secondary"
          size="small"
          aria-pressed={agentOpen}
          aria-label="Agent"
          onClick={toggleAgent}
          className="size-9 p-0 [&_svg]:size-5"
        >
          <Bot aria-hidden size={20} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Agent</TooltipContent>
    </Tooltip>
  );
}

/**
 * The trigger for one page-support mode, placed by `PageHeader` and nowhere else, beside the
 * registrar (`SupportRegistrar`) whose drawer it opens. Pressing the open mode closes it; pressing
 * another switches the rail to that one. The page decides which modes it offers; that is
 * presentation, never the guard — the panel's own reads and writes are refused by RLS regardless.
 */
export function SupportTrigger({ mode, size }: { mode: SupportMode; size?: import('../controls/button').ButtonSize }) {
  const { supportMode, toggleSupport, organizationActivity, activityContext, activityFilter, showActivity, openActivity, closeActivity } = useWorkspaceRail();
  const sharedActivity = mode === 'activity' && organizationActivity && activityContext;
  const active = sharedActivity ? showActivity && JSON.stringify(activityFilter) === JSON.stringify(activityContext) : supportMode === mode;
  const { label, icon: Icon } = SUPPORT_MODE_LABELS[mode];

  return (
    <Button
      type="button"
      tone="secondary"
      size={size}
      aria-pressed={active}
      onClick={() => { if (sharedActivity) { if (active) closeActivity(); else openActivity(activityContext); } else toggleSupport(mode); }}
      className="gap-1.5"
    >
      <Icon aria-hidden size={16} />
      {label}
    </Button>
  );
}

/**
 * Where each panel sits, in every layout. Agent is workspace-global: it runs the full height and
 * its header takes the workspace header's band. The page panel is page-local: it starts beneath
 * that band (it is rendered inside `AppShell`, under the header), so its own header lines up with
 * the page's. The header height is `--header-height`, set once on the rail root.
 */
function panelClass(panel: Panel, layout: RailLayout, shown: boolean): string {
  if (!shown) return 'hidden';
  const global = panel === 'agent';
  const base = 'flex flex-col overflow-hidden bg-background';
  if (layout === 'wide' || layout === 'docked') {
    return cx(
      base,
      'shrink-0 self-start border-l border-border',
      global ? 'sticky top-0 h-svh' : 'sticky top-(--header-height) h-[calc(100svh-var(--header-height))]',
    );
  }
  if (layout === 'overlay') {
    return cx(
      base,
      'fixed right-0 bottom-0 z-40 w-full max-w-md border-l border-border shadow-lg',
      global ? 'top-0 left-auto h-dvh' : 'top-(--header-height)',
    );
  }
  if (global) return cx(base, 'fixed inset-x-0 top-0 z-50 h-dvh w-full overscroll-none');
  return cx(
    base,
    'fixed inset-x-0 bottom-[var(--mobile-nav-height,0px)] z-40 rounded-t-xl border-t border-border shadow-lg',
    'h-[min(85dvh,calc(100dvh-var(--header-height)))] max-h-[calc(100dvh-var(--header-height)-var(--mobile-nav-height,0px))]',
  );
}

function docked(layout: RailLayout) {
  return layout === 'wide' || layout === 'docked';
}

/** Agent's leading edge — the same handle every resizable page drawer uses. */
function AgentResizeHandle() {
  const { agentWidth, setAgentWidth } = useWorkspaceRail();
  return (
    <ResizeHandle
      label="Resize Agent"
      value={agentWidth}
      min={AGENT_MIN_WIDTH}
      max={AGENT_MAX_WIDTH}
      onChange={setAgentWidth}
      onReset={() => setAgentWidth(AGENT_DEFAULT_WIDTH)}
    />
  );
}

function subscribeToVisualViewport(onChange: () => void) {
  const viewport = window.visualViewport;
  viewport?.addEventListener('resize', onChange);
  viewport?.addEventListener('scroll', onChange);
  window.addEventListener('resize', onChange);
  return () => {
    viewport?.removeEventListener('resize', onChange);
    viewport?.removeEventListener('scroll', onChange);
    window.removeEventListener('resize', onChange);
  };
}

function visualViewportSnapshot() {
  const viewport = window.visualViewport;
  return `${viewport?.height ?? window.innerHeight}:${viewport?.offsetTop ?? 0}`;
}

function AgentPanel() {
  const { layout, agent, agentOpen, showAgent, closeAgent, agentWidth, agentReturnFocus } = useWorkspaceRail();
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const wasModal = useRef(false);
  const phone = layout === 'phone';
  const viewport = useSyncExternalStore(subscribeToVisualViewport, visualViewportSnapshot, () => '0:0');
  const [viewportHeight, viewportTop] = viewport.split(':').map(Number);
  // Mounted from first open and kept, so a conversation survives closing the panel.
  const [everOpened, setEverOpened] = useState(false);
  if (agentOpen && !everOpened) setEverOpened(true);

  const style: CSSProperties | undefined = docked(layout) ? { width: agentWidth }
    : phone && viewportHeight ? { height: viewportHeight, top: viewportTop } : undefined;

  useLayoutEffect(() => {
    if (!dialog) return;
    const modal = phone && showAgent;
    const focused = dialog.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    if (dialog.open && (!showAgent || wasModal.current !== modal)) dialog.close();
    if (showAgent && !dialog.open) {
      if (modal) dialog.showModal();
      else dialog.setAttribute('open', '');
      if (focused) focused.focus();
    }
    if (wasModal.current && !showAgent) agentReturnFocus.current?.focus();
    wasModal.current = modal;
  }, [dialog, phone, showAgent, agentReturnFocus]);

  return (
    <dialog ref={setDialog} role={phone ? 'dialog' : 'complementary'} aria-label="Agent" aria-modal={phone && showAgent ? true : undefined}
      onCancel={(event) => { event.preventDefault(); closeAgent(); }}
      className={cx('m-0 max-h-none border-0 p-0 text-foreground outline-none', layout !== 'overlay' && 'max-w-none', panelClass('agent', layout, showAgent), phone && 'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]')}
      style={style}>
      <VisualPortalScope container={dialog}>
      {docked(layout) ? <AgentResizeHandle /> : null}
      <div className="flex h-(--header-height) shrink-0 items-center gap-3 border-b border-border px-4">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">Agent</h2>
        <button
          type="button"
          onClick={closeAgent}
          aria-label="Close Agent"
          className={cx('flex size-10 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-foreground', FOCUS_RING)}
        >
          <X aria-hidden size={16} />
        </button>
      </div>
      {/* Not a scroll container: the transcript's `MessageScroller` is the one thing in Agent that scrolls. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{everOpened ? agent : null}</div>
      </VisualPortalScope>
    </dialog>
  );
}

/** The content area the page panel shares with the page: its width and where it sits in the viewport. */
type ContentArea = { width: number; left: number; right: number };

function useContentArea(element: HTMLElement | null): ContentArea | null {
  const [area, setArea] = useState<ContentArea | null>(null);
  useLayoutEffect(() => {
    const row = element?.parentElement;
    if (!row) return;
    const measure = () => {
      const rect = row.getBoundingClientRect();
      // A row with no width has not been laid out (hidden, or no layout engine): nothing to fit to yet.
      if (rect.width === 0) return;
      const next = { width: Math.round(rect.width), left: Math.round(rect.left), right: Math.round(window.innerWidth - rect.right) };
      setArea((previous) => previous && previous.width === next.width && previous.left === next.left && previous.right === next.right ? previous : next);
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(row);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [element]);
  return area;
}

/**
 * Where the page panel sits for the drawer on show. Docked takes the panel's own column; overlay
 * and expanded float over the content area — beneath the header, beside the sidebar, inside a
 * docked Agent — without reflowing the page under them.
 */
function pagePanelClass(presentation: ReturnType<typeof resolveDrawerGeometry>['presentation'], layout: RailLayout, shown: boolean) {
  if (!shown) return 'hidden';
  if (presentation === 'docked') return panelClass('page', layout, true);
  const base = 'flex flex-col overflow-hidden bg-background';
  if (presentation === 'overlay' || presentation === 'expanded') {
    return cx(base, 'fixed bottom-0 top-(--header-height) z-40 border-l border-border pr-[env(safe-area-inset-right)]', presentation === 'overlay' && 'shadow-lg');
  }
  if (presentation === 'fullscreen') return cx(base, 'fixed inset-x-0 top-(--header-height) z-40 border-t border-border px-[env(safe-area-inset-left)]');
  return cx(panelClass('page', 'phone', true), 'px-[env(safe-area-inset-left)]');
}

/** Rendered by `AppShell`, beneath the workspace header and beside the page — never by the rail. */
export function PagePanel() {
  const { layout, showPage, setPageSlot, pageStack, pagePresentations, resizePage, setPageCovered } = useWorkspaceRail();
  const [aside, setAside] = useState<HTMLElement | null>(null);
  const area = useContentArea(aside);
  const id = pageStack[pageStack.length - 1];
  const presentation = id ? pagePresentations[id] : undefined;
  const request = presentation?.request;
  const drawer = {
    layout,
    size: request?.size ?? 'standard',
    width: presentation?.width ?? null,
    expanded: presentation?.expanded ?? false,
    phone: request?.phone ?? 'sheet',
  } as const;

  // An expanded desktop sidebar collapses for a drawer that would otherwise squeeze the page, through
  // the sidebar's own temporary hold: never saved, ended by the person's own toggle, let go when the
  // last drawer closes (the sidebar then shows the person's own choice again). It is decided only
  // while no hold exists, so the room a collapse frees cannot start another decision.
  const sidebar = useOptionalSidebar();
  const holdCollapsed = sidebar?.holdCollapsed;
  const hold = sidebar?.collapseHold ?? 'none';
  const gain = sidebar && sidebar.viewport === 'desktop' && sidebar.open ? sidebarCollapseGain() : 0;
  const collapse = Boolean(showPage && area && hold === 'none' && shouldCollapseSidebar({ ...drawer, available: area.width, gain }));
  // While the sidebar animates closed, size the drawer for the room it is about to have, so it does not grow in view.
  const [pending, setPending] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!collapse || !area) return;
    setPending(area.width + gain);
    holdCollapsed?.(true);
  }, [collapse, area, gain, holdCollapsed]);
  useEffect(() => {
    if (pending === null) return;
    if (!area || area.width >= pending - 1 || hold !== 'held') {
      setPending(null);
      return;
    }
    const settle = window.setTimeout(() => setPending(null), 400);
    return () => window.clearTimeout(settle);
  }, [pending, area, hold]);
  const pageOpen = pageStack.length > 0;
  useEffect(() => {
    if (!pageOpen && hold !== 'none') holdCollapsed?.(false);
  }, [pageOpen, hold, holdCollapsed]);

  const available = area ? (collapse ? area.width + gain : Math.max(area.width, pending ?? 0)) : Number.POSITIVE_INFINITY;
  // Before the first measurement the panel docks at its preferred width, as it always has.
  const geometry = resolveDrawerGeometry({ ...drawer, available });
  const phone = layout === 'phone';
  const viewport = useSyncExternalStore(subscribeToVisualViewport, visualViewportSnapshot, () => '0:0');
  const [visualHeight, visualTop] = viewport.split(':').map(Number);
  const keyboard = phone && visualHeight && typeof window !== 'undefined' ? keyboardInset(window.innerHeight, visualHeight, visualTop) : 0;
  const covered = showPage && (geometry.presentation === 'expanded' || geometry.presentation === 'fullscreen');
  useEffect(() => setPageCovered(covered), [covered, setPageCovered]);
  useEffect(() => () => setPageCovered(false), [setPageCovered]);

  // Above the phone bar, or the keyboard when it is open, so the footer's actions stay in reach.
  const phoneBottom = `max(var(--mobile-nav-height, 0px), ${keyboard}px)`;
  const style: CSSProperties | undefined =
    geometry.presentation === 'docked' ? { width: geometry.width ?? undefined }
      : geometry.presentation === 'overlay' || geometry.presentation === 'expanded' ? { width: geometry.width ?? undefined, right: area?.right ?? 0 }
        : geometry.presentation === 'fullscreen' ? { bottom: phoneBottom }
          : { bottom: phoneBottom, height: `min(85dvh, calc(100dvh - var(--header-height) - ${phoneBottom}))`, maxHeight: 'none' };
  const resizable = Boolean(request?.resizable && geometry.bounds && id);
  const slotId = useId();

  return (
    <>
      <aside
        ref={setAside}
        aria-label="Page panel"
        aria-hidden={!showPage}
        data-presentation={showPage ? geometry.presentation : undefined}
        className={pagePanelClass(geometry.presentation, layout, showPage)}
        style={showPage ? style : undefined}
      >
        {showPage && resizable && geometry.bounds && id ? (
          <ResizeHandle
            label="Resize panel"
            controls={slotId}
            value={geometry.width ?? preferredDrawerWidth(request?.size ?? 'standard')}
            min={geometry.bounds.min}
            max={geometry.bounds.max}
            onChange={(width) => resizePage(id, width)}
            onCommit={(width) => resizePage(id, width, true)}
            onReset={() => resizePage(id, null, true)}
          />
        ) : null}
        <div ref={setPageSlot} id={slotId} className="flex min-h-0 min-w-0 flex-1 flex-col" />
      </aside>
      <OrganizationActivityPanel />
    </>
  );
}

/**
 * The workspace row: the whole shell (`main`, which hosts the page panel under its own header) and
 * Agent beside it. `main` never moves in the tree, so opening or closing a panel never remounts
 * the page, and the same two elements serve every layout — only their classes change. It owns
 * `--header-height`, so Agent's header and the workspace header are one band.
 */
export function WorkspaceRightRail({ main, bottomInset = false }: { main: ReactNode; /** True when the shell draws a persistent phone bottom bar; panels then stop above it. */ bottomInset?: boolean }) {
  return (
    <div className="flex min-h-svh w-full" style={HEADER_HEIGHT_STYLE}>
      {/* `contents` draws no box; it only carries `--mobile-nav-height` to both the page and Agent. */}
      <div className="contents" style={bottomInset ? MOBILE_NAV_HEIGHT_STYLE : undefined}>
        <div className="min-w-0 flex-1">{main}</div>
        <AgentPanel />
      </div>
    </div>
  );
}


/** Global organization history shares rail geometry/arbitration, not page-support registration. */
export function OrganizationActivityTrigger() {
  const { showActivity, activityPanelId, toggleActivity } = useWorkspaceRail();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" tone="secondary" size="small" aria-label="Organization activity"
          aria-expanded={showActivity} aria-controls={activityPanelId} onClick={toggleActivity} className="size-9 shrink-0 p-0">
          <History aria-hidden size={20} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>Activity</TooltipContent>
    </Tooltip>
  );
}

function OrganizationActivityPanel() {
  const { layout, organizationActivity, activityOpen, showActivity, activityPanelId, activityFilter, openActivity, closeActivity, pageStack, setActivityCovered } = useWorkspaceRail();
  const scope = useShellLayout().preferenceScope;
  const request: PageDrawerRequest = { size: 'standard', resizable: true, phone: 'fullscreen', widthKey: 'organization.activity' };
  const [width, setWidth] = useState<number | null>(() => readRememberedWidth(request, scope));
  const [expanded, setExpanded] = useState(false);
  const [element, setElement] = useState<HTMLElement | null>(null);
  const area = useContentArea(element);
  const geometry = resolveDrawerGeometry({ layout: layout === 'phone' ? 'phone' : 'overlay', available: area?.width ?? (typeof window === 'undefined' ? 448 : window.innerWidth), size: 'standard', width, expanded, phone: 'fullscreen' });
  const viewport = useSyncExternalStore(subscribeToVisualViewport, visualViewportSnapshot, () => '0:0');
  const [visualHeight, visualTop] = viewport.split(':').map(Number);
  const keyboard = layout === 'phone' && visualHeight ? keyboardInset(window.innerHeight, visualHeight, visualTop) : 0;
  const covered = showActivity && (expanded || layout === 'phone');
  useEffect(() => setActivityCovered(covered), [covered, setActivityCovered]);
  useEffect(() => () => setActivityCovered(false), [setActivityCovered]);
  if (!activityOpen && expanded) setExpanded(false);
  useEffect(() => {
    if (showActivity) element?.querySelector<HTMLElement>('h2')?.focus();
  }, [showActivity, element]);
  if (!organizationActivity) return null;
  const resize = (next: number | null, commit = false) => {
    setWidth(next);
    if (commit) rememberWidth(request, next, scope);
  };
  const backLabel = pageStack.length && activityFilter ? `Back to ${activityFilter.label}` : 'Back to all activity';
  return (
    <aside ref={setElement} id={activityPanelId} hidden={!showActivity} role="dialog" aria-modal="false"
      aria-label="Organization activity" data-presentation={showActivity ? geometry.presentation : undefined}
      className={pagePanelClass(geometry.presentation, layout, showActivity)}
      style={layout === 'phone' ? { bottom: `max(var(--mobile-nav-height, 0px), ${keyboard}px)` } : { width: geometry.width ?? undefined, right: area?.right ?? 0 }}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.stopPropagation();
          closeActivity();
        }
      }}>
      {showActivity && geometry.bounds ? <ResizeHandle label="Resize activity" controls={activityPanelId} value={geometry.width ?? 448}
        min={geometry.bounds.min} max={geometry.bounds.max} onChange={next => resize(next)} onCommit={next => resize(next, true)} onReset={() => resize(null, true)} /> : null}
      <div data-drawer-chrome="" className="z-10 shrink-0 border-b border-border bg-surface">
        <DrawerHeaderBar requestClose={closeActivity} expandable={layout !== 'phone'} expanded={expanded} setExpanded={setExpanded}
          back={activityFilter ? <HeaderIconButton label={backLabel} tooltip="Back" onClick={() => { if (pageStack.length) closeActivity(); else openActivity(null); }}><ChevronLeft aria-hidden className="size-4" /></HeaderIconButton> : null}>
          <h2 tabIndex={-1} className="truncate text-base font-medium text-foreground outline-none">{activityFilter ? `Activity: ${activityFilter.label}` : 'Activity'}</h2>
        </DrawerHeaderBar>
      </div>
      {activityOpen ? organizationActivity : null}
    </aside>
  );
}
