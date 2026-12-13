'use client';

import { CommandCenterProvider, CommandPalette, SearchEntry } from '@/features/home/command-center';
import { LibraryMenu } from '@/features/library/library-nav';
import { HeaderConnectionsControl } from '@/features/integrations/connections/header-connections';
import type { HeaderConnections } from '@/lib/application/shell/connection-menu-model';
import { WORKSPACES } from '@/lib/navigation/workspaces';

import { OrganizationActivityTrigger } from '@/components/panels/workspace-right-rail';
import { WorkspaceHeader } from '@/components/headers/workspace-header';
import { Badge } from '@/components/display/data';
import { SIDEBAR_HEADER_HEIGHT } from '@/components/layout/workspace-geometry';
import { WorkspaceShell } from '@/components/layout/workspace-shell';
import { AccountMenu } from '@/components/navigation/account-menu';
import { SettingsNav } from '@/components/navigation/settings-nav';
import { NavigationLink } from '@/components/navigation/navigation-sample';
import { inSettingsContext, type SettingsSearchItem } from '@/lib/navigation/settings';
import type { SerializedLocationAccess } from '@/lib/route/page-location';
import { lastAppPathKey } from '@/lib/route/app-return';
import { ContextIdentity, ContextSwitcher, type SwitchableOrganization, type SwitcherContext } from '@/components/navigation/context-switcher';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from '@/components/ui/sidebar';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useWorkspaceRail } from '@/components/panels/workspace-right-rail';
import { cx, FOCUS_RING } from '@/components/class-names';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/controls/confirm-submit';
import { CreateBusinessForm } from '@/features/tenancy/create-business-form';
import {
  BarChart3,
  Bot,
  Tags,
  Building2,
  CalendarDays,
  Check,
  ChevronRight,
  ChevronsUpDown,
  Banknote,
  CircleDollarSign,
  FileText,
  ClipboardList,
  CreditCard,
  Filter,
  Globe,
  Hash,
  History,
  Home,
  Gauge,
  GitBranch,
  ContactRound,
  Headset,
  Layers,
  Library,
  MapPin,
  Megaphone,
  Inbox,
  LayoutTemplate,
  ListChecks,
  MessageSquare,
  MessagesSquare,
  PanelTop,
  PanelsTopLeft,
  Package,
  Phone,
  ShieldCheck,
  Plug,
  Receipt,
  Repeat,
  Scale,
  TrendingUp,
  Server,
  Settings,
  Timer,
  TriangleAlert,
  UserCog,
  Users,
  Workflow,
  Wrench,
  Zap,
  type LucideIcon,
  Code,
} from 'lucide-react';
import {
  activeItemKey,
  shellHomeItem,
  topLevelSections,
  workspaceNavigation,
  type HeaderUtility,
  inPlatformScope,
  showsSetupStatus,
  itemContains,
  type NavItem,
  type ShellSection,
} from '@/lib/navigation/shell';
import { unifiedNavigation } from '@/lib/navigation/unified-layout';
import { continuousHome, continuousNavigation, type ContinuousGroup } from '@/lib/navigation/continuous-layout';
import { workspaceSwitcher, type WorkspaceSwitcher } from '@/lib/navigation/workspace-switcher';
import type { NavigationLayout, NavigationPreference } from '@/lib/navigation/layout-preference';
import { PersonalSetup } from '@/features/account/personal-setup';
import { LayoutMenuItems } from '@/features/account/layout-menu';
import type { PersonalAppearancePreferences } from '@/lib/design-system';
import { SetupStatusControl } from '@/features/setup/setup-status';
import type { SetupStatus } from '@/lib/application/setup/status';

/** Renderers share the selected projection and decide no destination eligibility. */

/**
 * The layout the shell resolved for this person, for the few pages whose presentation follows it
 * (the organization Dashboard in the continuous layout). Presentation only: it grants nothing.
 */
const NavigationLayoutContext = createContext<NavigationLayout>('contextual');
export function useNavigationLayout(): NavigationLayout {
  return useContext(NavigationLayoutContext);
}

/**
 * One icon per area, keyed by segment rather than declared on `Area` itself â€” icon choice is how
 * the shell draws the IA, not part of what the IA is (`navigation.ts` stays segments, labels,
 * groups, modules). `navigation.test.ts` asserts every sidebar `AREAS` entry has one here, so a new
 * area without an icon fails at the gate rather than rendering blank in the rail.
 */
export const AREA_ICONS: Record<string, LucideIcon> = {
  calendar: CalendarDays,
  home: Home,
  library: Library,
  marketing: Megaphone,
  support: Headset,
  'support-cases': ClipboardList,
  'support-queue-workbench': ListChecks,
  'support-service-levels-view': Timer,
  'support-reports': BarChart3,
  'marketing-campaigns': Megaphone,
  'marketing-audiences': Users,
  'marketing-leads': Inbox,
  'marketing-performance': BarChart3,
  'ai-activity': History,
  'ai-evaluations': ListChecks,
  ai: Bot,
  work: ClipboardList,
  field: Wrench,
  sales: Users,
  pipeline: Filter,
  'opportunity-pipeline': GitBranch,
  comms: MessagesSquare,
  calls: Phone,
  'comms-inbox': MessageSquare,
  'finance-catalog': Tags,
  'finance-subscriptions': Repeat,
  'finance-costs': Scale,
  'finance-economics': TrendingUp,
  'finance-quotes': FileText,
  'finance-invoices': Receipt,
  'finance-payments': Banknote,
  'finance-reports': BarChart3,
  'comms-numbers': Hash,
  'automation-rules': Workflow,
  'automation-messages': MessageSquare,
  'automation-activity': History,
  'studio-website': PanelTop,
  'studio-forms': ListChecks,
  'studio-portal': Users,
  'studio-templates': LayoutTemplate,
  schedule: CalendarDays,
  customers: ContactRound,
  locations: MapPin,
  assets: Package,
  resources: Layers,
  insights: BarChart3,
  finance: CircleDollarSign,
  automations: Zap,
  studio: Globe,
  settings: Settings,
};

/** Every item the projection can produce: the areas and the Administration destinations. */
export const NAV_ICONS: Record<string, LucideIcon> = {
  ...AREA_ICONS,
  'workspace-dashboard': Gauge,
  'workspace-configuration': Settings,
  // Studio's creation context in the unified layout (ADR-056).
  'studio-experiences': LayoutTemplate,
  'studio-interface': PanelsTopLeft,
  // Workspace destinations share their icons across sidebar, rail and phone Menu.
  'workspace-crm': Users,
  'workspace-communications': MessagesSquare,
  'workspace-marketing': Megaphone,
  'workspace-support': Headset,
  'workspace-ai': Bot,
  'workspace-finance': CircleDollarSign,
  'workspace-automations': Zap,
  'workspace-field': Wrench,
  'workspace-studio': Globe,
  team: UserCog,
  connections: Plug,
  plan: CreditCard,
  administration: ShieldCheck,
  'platform-overview': Gauge,
  'platform-organizations': Building2,
  'platform-templates': LayoutTemplate,
  'platform-group-infrastructure': Server,
  'platform-group-reliability': TriangleAlert,
  'platform-group-developer': Code,
  'platform-link-ai-runtime': Server,
};

/** The key a row's icon is drawn from: a row a layout made unique to its group (`{group}/{key}`) keeps its own key's icon. */
function iconKey(key: string): string {
  return key in NAV_ICONS ? key : key.slice(key.lastIndexOf('/') + 1);
}

/**
 * A page nested inside a row that is itself nested inside a row. The same link-and-disclosure
 * shape as `NavRow`, in `SidebarMenuSub`'s vocabulary instead of `SidebarMenu`'s, and recursive
 * through `NavItem.children` rather than a case built for particular groups by name.
 */
function NavSubRow({ item, active }: { item: NavItem; active: string | null }) {
  const current = item.key === active;
  const inside = itemContains(item, active);
  const [open, setOpen] = useState(inside);
  const [wasInside, setWasInside] = useState(inside);
  if (inside !== wasInside) {
    setWasInside(inside);
    if (inside) setOpen(true);
  }

  const tall = item.section !== 'home' && item.section !== 'library' && 'h-auto min-h-11 md:min-h-7';
  const link = (
    <SidebarMenuSubButton asChild isActive={current} className={cx(item.children && 'flex-1', tall)}>
      <NavigationLink href={item.href} aria-current={current ? 'page' : undefined}>
        <span>{item.label}</span>
      </NavigationLink>
    </SidebarMenuSubButton>
  );

  if (!item.children) return <SidebarMenuSubItem>{link}</SidebarMenuSubItem>;

  // A grouping with no page of its own (a workspace's Settings with several doors): the whole row
  // discloses its pages, and its redirect-only address is never drawn as a link.
  if (item.group) {
    return (
      <SidebarMenuSubItem>
        <Collapsible open={open} onOpenChange={setOpen}>
          <SidebarMenuSubButton asChild className={cx('w-full', tall)}>
            <CollapsibleTrigger>
              <span>{item.label}</span>
              <ChevronRight aria-hidden className="ml-auto transition-transform [[data-state=open]>&]:rotate-90" />
            </CollapsibleTrigger>
          </SidebarMenuSubButton>
          <CollapsibleContent>
            <SidebarMenuSub className="mx-2 mt-1">
              {item.children.map((child) => (
                <NavSubRow key={child.key} item={child} active={active} />
              ))}
            </SidebarMenuSub>
          </CollapsibleContent>
        </Collapsible>
      </SidebarMenuSubItem>
    );
  }

  return (
    <SidebarMenuSubItem>
      <Collapsible open={open} onOpenChange={setOpen}>
        <div className="flex items-center gap-1">
          {link}
          <CollapsibleTrigger
            aria-label={`${open ? 'Collapse' : 'Expand'} ${item.label}`}
            className={cx(
              FOCUS_RING,
              'flex size-11 shrink-0 items-center justify-center rounded text-sidebar-foreground md:size-6 transition-transform hover:bg-sidebar-accent data-[state=open]:rotate-90',
            )}
          >
            <ChevronRight aria-hidden size={14} />
          </CollapsibleTrigger>
        </div>
        <CollapsibleContent>
          <SidebarMenuSub className="mx-2 mt-1">
            {item.children.map((child) => (
              <NavSubRow key={child.key} item={child} active={active} />
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </Collapsible>
    </SidebarMenuSubItem>
  );
}

/**
 * A leaf is a link. A row with pages is a link and a disclosure, open while the person is inside it.
 */
function NavRow({ item, active, owns = false }: { item: NavItem; active: string | null; owns?: boolean }) {
  const Icon = NAV_ICONS[iconKey(item.key)];
  const current = item.key === active;
  // `owns`: the address belongs to this group even where none of its rows is selected (a task, a record).
  const inside = owns || itemContains(item, active);
  // The collapsed rail cannot show a group's pages, so the group itself carries the selection there.
  // Only `aria-current` names the page; this is the shared selected styling and nothing more.
  const sidebar = useSidebar();
  const railSelected = owns && !current && !sidebar.isMobile && sidebar.state === 'collapsed';
  const [open, setOpen] = useState(inside);
  // Opens on the render that moves the person inside, not in an effect after it: the branch is
  // never drawn closed for a frame first. Leaving does not close it â€” that is theirs to do.
  const [wasInside, setWasInside] = useState(inside);
  if (inside !== wasInside) {
    setWasInside(inside);
    if (inside) setOpen(true);
  }

  if (item.group && item.children) return <NavGroupRow item={item} active={active} open={open} setOpen={setOpen} />;

  const link = (
    <SidebarMenuButton asChild isActive={current || railSelected} tooltip={item.label} className={item.children ? 'max-md:min-h-11' : undefined}>
      <NavigationLink href={item.href} aria-current={current ? 'page' : undefined}>
        {Icon ? <Icon aria-hidden /> : null}
        <span>{item.label}</span>
      </NavigationLink>
    </SidebarMenuButton>
  );

  if (!item.children) return <SidebarMenuItem className={item.key === 'workspace-configuration' || item.key.startsWith('platform-link-') ? 'mt-2 border-t border-sidebar-border pt-2' : undefined}>{link}</SidebarMenuItem>;

  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <SidebarMenuItem>
        {link}
        <CollapsibleTrigger asChild>
          <SidebarMenuAction
            aria-label={`${open ? 'Collapse' : 'Expand'} ${item.label}`}
            className="data-[state=open]:rotate-90 max-md:top-0! max-md:right-0! max-md:h-11! max-md:w-11!"
          >
            <ChevronRight aria-hidden />
          </SidebarMenuAction>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {item.children.map((child) => (
              <NavSubRow key={child.key} item={child} active={active} />
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

/**
 * A grouping parent with no page of its own (a workspace's Configuration with several pages): the whole row expands and
 * collapses its children, and only the children are destinations. The collapsed rail has no room
 * for children, so there the row opens the navigation (the tablet overlay, or the desktop sidebar)
 * with the group already expanded.
 */
function NavGroupRow({ item, active, open, setOpen }: { item: NavItem; active: string | null; open: boolean; setOpen: (open: boolean) => void }) {
  const Icon = NAV_ICONS[iconKey(item.key)];
  const sidebar = useSidebar();
  return (
    <Collapsible asChild open={open} onOpenChange={setOpen}>
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton
            tooltip={item.label}
            className="max-md:min-h-11"
            onClick={(event) => {
              if (sidebar.isMobile || sidebar.state !== 'collapsed') return;
              event.preventDefault();
              sidebar.setOpen(true);
              setOpen(true);
            }}
          >
            {Icon ? <Icon aria-hidden /> : null}
            <span>{item.label}</span>
            <ChevronRight aria-hidden className="ml-auto transition-transform [[data-state=open]>&]:rotate-90" />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {item.children!.map((child) => (
              <NavSubRow key={child.key} item={child} active={active} />
            ))}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

/**
 * Home, Search, Calendar and Library: the same primary controls at every depth of the organization, drawn once
 * by this component for the business's own rows and for any workspace or Administration context.
 */
function PrimaryNavigation({ organizationId, home, calendar, library, active }: { organizationId: string; home?: NavItem; calendar?: NavItem; library?: NavItem; active: string | null }) {
  return (
    <SidebarGroup>
      <SidebarMenu>
        {home ? <NavRow item={home} active={active} /> : null}
        <SidebarMenuItem><SearchEntry /></SidebarMenuItem>
        {calendar ? <NavRow item={calendar} active={active} /> : null}
        {library ? <LibraryMenu organizationId={organizationId} label={library.label} /> : null}
      </SidebarMenu>
    </SidebarGroup>
  );
}

/**
 * The entered context's identity, and the one control that leaves it for another workspace: it
 * names where the person is (a heading, never a selected page) and opens the workspace list, where
 * choosing one opens that workspace's Dashboard. The collapsed rail draws the same control as its
 * glyph, with the same name. With nowhere else to go it is the plain heading it always was.
 */
function WorkspaceHeading({ workspace, label, switcher }: { workspace: NavItem; label: string; switcher?: WorkspaceSwitcher }) {
  const Icon = NAV_ICONS[workspace.key];
  const sidebar = useSidebar();
  const choices = switcher?.items.filter((item) => item.key !== workspace.key) ?? [];
  if (!switcher || choices.length === 0) {
    return (
      <SidebarMenuItem>
        <SidebarMenuButton asChild tooltip={label} className="font-semibold hover:bg-transparent">
          <h2 aria-label={label}>
            {Icon ? <Icon aria-hidden data-workspace-icon /> : null}
            <span>{label}</span>
          </h2>
        </SidebarMenuButton>
      </SidebarMenuItem>
    );
  }
  const rail = !sidebar.isMobile && sidebar.state === 'collapsed';
  return (
    <SidebarMenuItem>
      <h2 aria-label={label}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              tooltip={`${label} · Switch workspace`}
              aria-label={`${label}, switch workspace`}
              data-workspace-switcher
              className="font-semibold max-md:min-h-11 data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              {Icon ? <Icon aria-hidden data-workspace-icon /> : null}
              <span>{label}</span>
              <ChevronsUpDown aria-hidden className="ml-auto size-3.5 shrink-0 text-muted" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={rail ? 'right' : 'bottom'}
            align="start"
            className="max-h-[min(70dvh,32rem)] w-(--radix-dropdown-menu-trigger-width) min-w-56 overflow-y-auto"
          >
            {switcher.items.map((item) => {
              const ItemIcon = NAV_ICONS[item.key];
              const current = item.key === switcher.current;
              return (
                <DropdownMenuItem key={item.key} asChild>
                  <NavigationLink href={item.href} aria-current={current ? 'true' : undefined} className={cx('min-h-10 md:min-h-8', current && 'font-medium')}>
                    {ItemIcon ? <ItemIcon aria-hidden /> : null}
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {current ? <Check aria-hidden className="size-4" /> : null}
                  </NavigationLink>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </h2>
    </SidebarMenuItem>
  );
}

/**
 * One workspace in the continuous layout: a plain heading naming the workspace, then its pages. The
 * heading is a label over its list, never a control: no link, chevron, hover or selected state. On
 * the collapsed rail the heading has no room, so a rule separates one workspace's glyphs from the next.
 */
function ContinuousGroupSection({ group, active }: { group: ContinuousGroup; active: string | null }) {
  const id = `${useId()}-heading`;
  return (
    <SidebarGroup role="group" aria-labelledby={id} data-continuous-group={group.key} className="py-1 group-data-[collapsible=icon]:border-t group-data-[collapsible=icon]:border-sidebar-border">
      <SidebarGroupLabel asChild>
        <h2 id={id}>{group.label}</h2>
      </SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu>
          {group.items.map((item) => (
            <NavRow key={item.key} item={item} active={active} />
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}

/**
 * Every breakpoint draws the same resolved sections: the primary controls, then either the business's
 * workspace directory or, once somebody has entered a workspace or Administration, that context's own
 * destinations. Leaving a context is Home's job, so no separate "back" row is drawn.
 */
export function OrgNav({ sections, organizationId, layout = 'contextual', pathname: shown, label = 'This business' }: {
  sections: ShellSection[];
  organizationId: string;
  /** The arrangement to draw (ADR-056). Both draw the same authorized projection. */
  layout?: NavigationLayout;
  /** An address to draw the navigation for instead of the current one: the Studio navigation preview. */
  pathname?: string;
  /** The landmark's name; a preview names itself so it is never confused with the real navigation. */
  label?: string;
}) {
  const routed = usePathname();
  const pathname = shown ?? routed;
  const continuous = layout === 'continuous' ? continuousNavigation(sections, pathname) : null;
  const unified = layout === 'unified' ? unifiedNavigation(sections, pathname) : null;
  const context = continuous ? continuous.context : unified ? unified.context : workspaceNavigation(sections, pathname);
  const topLevel = topLevelSections(sections);
  const home = continuous ? continuousHome(sections) : shellHomeItem(sections);
  const calendar = topLevel.flatMap(section => section.items).find(item => item.key === 'calendar');
  const library = topLevel.flatMap((section) => section.items).find((item) => item.key === 'library');
  const flowing = continuous && !context ? continuous : null;
  const navigation = flowing ? [] : unified?.sections ?? context?.sections ?? topLevel
    .map((section) => ({ ...section, label: section.key === 'home' ? 'Workspaces' : section.label, items: section.items.filter((item) => !['home', 'calendar', 'library'].includes(item.key)) }))
    .filter((section) => section.items.length);
  const active = flowing
    ? flowing.overview ? home?.key ?? null : activeItemKey([...sections.filter((section) => section.key === 'home'), ...flowing.groups.map((group) => ({ key: 'workspaces' as const, label: null, items: group.items })), { key: 'administration', label: null, items: flowing.administration }], pathname)
    : activeItemKey([...sections.filter((section) => section.key === 'home'), ...navigation], pathname);
  const switcher = context ? workspaceSwitcher(sections, pathname, layout) : undefined;
  const { setOpenMobile } = useSidebar();
  // Arriving at a page far down the continuous list brings its row into view once; afterwards the
  // list keeps wherever the person scrolled it. Samples (an explicit address) never scroll anything.
  const navRef = useRef<HTMLElement>(null);
  const followsRoute = shown === undefined;
  useEffect(() => {
    if (layout !== 'continuous' || !followsRoute) return;
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [layout, followsRoute]);

  const group = (section: ShellSection) => (
    <SidebarGroup key={section.key} className={!context && (section.key === 'administration' || section.key === 'creation') ? 'border-t border-sidebar-border' : undefined}>
      {section.label && context ? (
        <SidebarMenu data-workspace-heading className="mb-2 border-b border-sidebar-border pb-2">
          <WorkspaceHeading workspace={context.workspace} label={section.label} switcher={switcher} />
        </SidebarMenu>
      ) : section.label ? <SidebarGroupLabel>{section.label}</SidebarGroupLabel> : null}
      <SidebarGroupContent>
        <SidebarMenu>
          {section.items.map((item) => (
            <NavRow key={item.key} item={item} active={active} owns={!context && unified?.owner === item.key} />
          ))}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
  return (
    <nav ref={navRef} aria-label={label} data-navigation-layout={layout} className="flex flex-1 flex-col" onClick={(event) => {
      if ((event.target as Element).closest('a[href]')) setOpenMobile(false);
    }}>
      <PrimaryNavigation organizationId={organizationId} home={home} calendar={calendar} library={library} active={active} />
      {navigation.map(group)}
      {flowing ? <>
        {flowing.groups.map((workspace) => <ContinuousGroupSection key={workspace.key} group={workspace} active={active} />)}
        {flowing.administration.length ? (
          <SidebarGroup className="border-t border-sidebar-border">
            <SidebarMenu>{flowing.administration.map((item) => <NavRow key={item.key} item={{ ...item, destinations: undefined }} active={active} />)}</SidebarMenu>
          </SidebarGroup>
        ) : null}
      </> : null}
    </nav>
  );
}

export type { SwitchableOrganization };

function MobileAgentEntry() {
  const { agentOpen, openAgent } = useWorkspaceRail();
  const { setOpenMobile, mobileTriggerRef } = useSidebar();
  return (
    <SidebarMenu className="md:hidden">
      <SidebarMenuItem>
        <SidebarMenuButton aria-pressed={agentOpen} onClick={() => {
          setOpenMobile(false);
          openAgent(mobileTriggerRef.current);
        }}>
          <Bot aria-hidden /><span>Agent</span>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

/**
 * The whole operator sidebar: identity and context switching in the header, Setup (while it
 * applies) and the projected sections in the content, the account menu in the footer.
 * `collapsible="icon"` and everything collapse-related is `Sidebar`'s own state, shared with every
 * other workspace shell rather than a second, `localStorage`-backed implementation beside it. On a phone
 * the same sidebar is the Menu: its own Sheet, opened from the right (`mobileSide`), drawing these same sections.
 */
export function OrgSidebar({
  mark,
  name,
  organizations,
  current,
  sections,
  settings,
  email,
  signOutAction,
  displayName,
  setupPending,
  organizationId,
  onNewBusiness,
  navigation,
  ...props
}: {
  organizationId: string;
  /** This person's resolved layout (ADR-063): which arrangement draws, and the account menu's in-place choice. */
  navigation?: NavigationPreference;
  displayName?: string;
  /** True while the business is in SETUP: the switcher says so, quietly, beneath its name. */
  setupPending?: boolean;
  /** Opens the create-business form, for a person who may start another business. */
  onNewBusiness?: () => void;
  mark: ReactNode;
  name: string;
  organizations: SwitchableOrganization[];
  current: SwitcherContext;
  sections: ShellSection[];
  /** Present while the person is inside Settings: the destinations that replace the workspaces. */
  settings?: { organizationId: string; sections: ShellSection[]; search: SettingsSearchItem[] } | null;
  /** True only while the business is in SETUP â€” the layout decides, from `operationalState`. */
  email: string;
  signOutAction: () => Promise<void>;
} & React.ComponentProps<typeof Sidebar>) {
  const navigationLayout: NavigationLayout = navigation?.layout ?? 'contextual';
  return (
    <Sidebar collapsible="icon" mobileSide="right" {...props}>
      <SidebarHeader className={cx(SIDEBAR_HEADER_HEIGHT, 'justify-center border-b border-sidebar-border pr-12 md:pr-2')}>
        <ContextSwitcher mark={mark} current={current} organizations={organizations} setupPending={setupPending} onNewBusiness={onNewBusiness} />
      </SidebarHeader>
      {/* The continuous list is long: it scrolls on its own, on the collapsed rail too, between the fixed header and account footer. */}
      <SidebarContent className={navigationLayout === 'continuous' && !settings ? 'group-data-[collapsible=icon]:overflow-auto' : undefined}>
        {settings ? (
          <SettingsNav organizationId={settings.organizationId} organizationName={name} sections={settings.sections} search={settings.search} returnHrefs={sections.flatMap((section) => section.items.flatMap((item) => [item.href, ...(item.activeHrefs ?? []), ...(item.destinations ?? []).map((destination) => destination.href)]))} />
        ) : (
          <OrgNav sections={sections} organizationId={organizationId} layout={navigationLayout} />
        )}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border">
        <MobileAgentEntry />
        <AccountMenu email={email} signOutAction={signOutAction} displayName={displayName} role={current.kind === 'business' ? current.role : undefined} personal={navigation ? <LayoutMenuItems navigation={navigation} /> : undefined} />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/**
 * The sidebar while the business's commercial service access is locked: identity and context
 * switching, one row to where recovery lives, GildOps staff's Administration entry (which stays
 * reachable while GildOps' own service is locked), and the account menu. Not the enforcement â€”
 * every page and action refuses on its own â€” only the shell agreeing with them, so a locked person
 * is not offered twelve doors that all lead to the same locked screen.
 */
export function LockedOrgSidebar({
  organizationId,
  mark,
  name,
  role,
  organizations,
  administration,
  email,
  signOutAction,
  ...props
}: {
  organizationId: string;
  mark: ReactNode;
  name: string;
  role: string;
  organizations: SwitchableOrganization[];
  administration?: NavItem;
  email: string;
  signOutAction: () => Promise<void>;
} & React.ComponentProps<typeof Sidebar>) {
  const current = usePathname().includes('/settings/plan');

  return (
    <Sidebar collapsible="icon" mobileSide="right" {...props}>
      <SidebarHeader className={cx(SIDEBAR_HEADER_HEIGHT, 'justify-center border-b border-sidebar-border pr-12 md:pr-2')}>
        {/* Recovery keeps the phone identity noninteractive. */}
        <div className="md:hidden">
          <ContextIdentity mark={mark} name={name} role={role} />
        </div>
        <div className="hidden md:block">
          <ContextSwitcher
            mark={mark}
            current={{ kind: 'business', organizationId, name, role }}
            organizations={organizations}
          />
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton asChild isActive={current} tooltip="Plan & usage">
                <Link
                  href={`/organizations/${organizationId}/settings/plan`}
                  aria-current={current ? 'page' : undefined}
                >
                  <Settings aria-hidden />
                  <span>Plan &amp; usage</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
        {administration ? (
          <SidebarGroup className="border-t border-sidebar-border">
            <SidebarMenu>
              <NavRow item={{ ...administration, destinations: undefined }} active={null} />
            </SidebarMenu>
          </SidebarGroup>
        ) : null}
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border"><AccountMenu email={email} signOutAction={signOutAction} locked /></SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/**
 * Layouts persist across client navigation. The identity is always this organization's own â€”
 * Administration inside GildOps changes the navigation, never who the person is working as.
 */
export function OrganizationFrame({
  organizationId, name, role, mark, organizations, sections, utilities, settings, settingsSearch,
  locked, email, signOutAction, agent, children, displayName = '', setupPending = false, setupStatus = null, locationAccess, hostedData = false, headerConnections, organizationActivity,
  navigation, personalSetupDue = false, appearance = null,
}: {
  /** This person's layout, resolved on the server: browser override, account default, application default. */
  navigation?: NavigationPreference;
  /** True only for an account whose first-run personal setup is explicitly due. */
  personalSetupDue?: boolean;
  /** The account's saved appearance, the starting point of the personal setup's appearance step. */
  appearance?: PersonalAppearancePreferences | null;
  displayName?: string;
  /** A development server reading the hosted project (`developmentSupabaseTarget`). Never true in production. */
  hostedData?: boolean;
  /** The shell's entitlement and permission facts, for pages whose location the resolver owns. */
  locationAccess?: SerializedLocationAccess;
  setupPending?: boolean;
  /** Read only while the business is in SETUP; drawn as the header's setup control. */
  setupStatus?: SetupStatus | null;
  organizationId: string;
  name: string;
  role: string;
  mark: ReactNode;
  organizations: SwitchableOrganization[];
  sections: ShellSection[];
  utilities: HeaderUtility[];
  headerConnections?: HeaderConnections | null;
  organizationActivity?: ReactNode;
  settings: ShellSection[];
  settingsSearch: SettingsSearchItem[];
  locked: boolean;
  email: string;
  signOutAction: () => Promise<void>;
  agent: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const navigationLayout: NavigationLayout = navigation?.layout ?? 'contextual';
  const settingsContext = inSettingsContext(pathname, organizationId) && settings.length > 0;
  const enteredWorkspace = workspaceNavigation(sections, pathname)?.workspace;
  const workspace = WORKSPACES.find(candidate => `workspace-${candidate.key}` === enteredWorkspace?.key);

  // The last page of this business that was not Settings, so "Back to app" can return to it. Kept
  // per tab and validated again when read; losing it only means Back goes to Home.
  useEffect(() => {
    if (inSettingsContext(pathname, organizationId) || !pathname.startsWith(`/organizations/${organizationId}/`)) return;
    try {
      window.sessionStorage.setItem(lastAppPathKey(organizationId), pathname);
    } catch {
      /* storage can be unavailable; Back falls back to Home */
    }
  }, [pathname, organizationId]);
  const current: SwitcherContext = { kind: 'business', organizationId, name, role };
  // Somebody who manages a business may start another: the first-time owner's form, then its starting points.
  const [creating, setCreating] = useState(false);
  const mayCreate = organizations.some((organization) => organization.manages);
  // A locked GildOps keeps Administration working: recovery replaces the sidebar everywhere else.
  const recovery = locked && !inPlatformScope(pathname);
  const administration = sections.find((section) => section.key === 'administration')?.items[0];
  const shared = { mark, name, organizations, email, signOutAction };
  // ADR-050: the organization header carries no workspace Calendar shortcut. Calendars stay registered
  // destinations in primary navigation, with contextual Dashboard links.
  return (
    <CommandCenterProvider key={organizationId} organizationId={organizationId} displayName={displayName}><WorkspaceShell
      locationNavigation={{ organizationId, sections: recovery ? [] : settingsContext ? settings : sections, configurationHrefs: recovery ? [] : settingsSearch.map((item) => item.href), ...(recovery || !locationAccess ? {} : { access: locationAccess }), ...(recovery || settingsContext ? {} : { workspaces: workspaceSwitcher(sections, pathname, navigationLayout) }) }}
      sidebar={recovery ? <LockedOrgSidebar organizationId={organizationId} role={role} administration={administration} {...shared} /> : <OrgSidebar {...shared} organizationId={organizationId} displayName={displayName} setupPending={setupPending} onNewBusiness={mayCreate ? () => setCreating(true) : undefined} current={current} sections={sections} navigation={navigation} settings={settingsContext ? { organizationId, sections: settings, search: settingsSearch } : null} />}
      header={
        <WorkspaceHeader
          navigationTrigger="always"
          agentTrigger="md"
          utilities={utilities}
          activityControl={!recovery && organizationActivity && !inPlatformScope(pathname) ? <OrganizationActivityTrigger/> : undefined}
          utilityControls={headerConnections ? { connections: <HeaderConnectionsControl key={organizationId} organizationId={organizationId} initial={headerConnections} workspace={workspace && enteredWorkspace ? { key: workspace.key, label: enteredWorkspace.label } : undefined} /> } : undefined}
          beforeActions={<>
            {hostedData ? <Badge tone="danger" className="shrink-0 font-semibold">HOSTED DATA</Badge> : null}
            {!recovery ? <CommandPalette /> : null}
            {!recovery && setupStatus && showsSetupStatus(pathname, organizationId) ? <SetupStatusControl organizationId={organizationId} initial={setupStatus} /> : null}
          </>}
        />
      }
      agent={agent}
      organizationActivity={!recovery && !inPlatformScope(pathname) ? organizationActivity : undefined}
    >
      <NavigationLayoutContext.Provider value={navigationLayout}>{children}</NavigationLayoutContext.Provider>
      {/* The first-run personal setup opens over the page the person arrived at, so a deep link or an
          invitation's destination is kept through finishing or skipping it. Never over recovery, the
          business's own Setup or Administration, which keep their own order. */}
      {personalSetupDue && !recovery && showsSetupStatus(pathname, organizationId) ? (
        <PersonalSetup mode="first-run" Navigation={OrgNav} sections={sections} organizationId={organizationId} navigation={navigation} appearance={appearance ?? {}} />
      ) : null}
      {mayCreate ? (
        <Dialog open={creating} onOpenChange={setCreating}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>New business</DialogTitle>
            </DialogHeader>
            <CreateBusinessForm />
          </DialogContent>
        </Dialog>
      ) : null}
    </WorkspaceShell></CommandCenterProvider>
  );
}
