import {
  Banknote,
  Bot,
  Calculator,
  Building2,
  CalendarClock,
  CalendarDays,
  ChartBar,
  ChartColumn,
  ChartNoAxesCombined,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  Code,
  ContactRound,
  CreditCard,
  FileText,
  Filter,
  FormInput,
  Gauge,
  GitBranch,
  Globe,
  Hash,
  Headset,
  History,
  Home,
  Inbox,
  Layers,
  LayoutTemplate,
  Library,
  ListOrdered,
  ListTree,
  Mail,
  MapPin,
  Megaphone,
  MessagesSquare,
  Package,
  PanelLeft,
  PanelTop,
  Palette,
  PanelsTopLeft,
  Phone,
  Plug,
  RadioTower,
  Receipt,
  Repeat,
  Scale,
  Server,
  Settings,
  ShieldCheck,
  Tags,
  Ticket,
  Timer,
  TrendingUp,
  TriangleAlert,
  UserCog,
  Users,
  UsersRound,
  Wallet,
  Workflow,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/**
 * The one navigation icon map, keyed by the projection's own keys: an area's segment, a workspace
 * row (`workspace-{key}`) or an Administration destination. The sidebar, the collapsed rail, the
 * phone Menu, the Dashboard's business-area cards and every destination shortcut draw from here, so
 * one destination has one glyph wherever it appears.
 *
 * Icon choice is how the shell draws the IA, not part of what the IA is, so it stays out of
 * `AREAS`. Destinations that can be on screen together never share a glyph (the continuous layout
 * shows every destination at once); `tests/unit/navigation-icons.test.ts` checks that across the
 * whole authorized projection. Lucide exports some icons under more than one name (`BarChart3` is
 * `ChartColumn`), so that check compares the icons themselves, never their names.
 */
export const AREA_ICONS: Record<string, LucideIcon> = {
  home: Home,
  calendar: CalendarDays,
  library: Library,
  // CRM
  sales: Users,
  customers: ContactRound,
  pipeline: Filter,
  'opportunity-pipeline': GitBranch,
  // Communications
  comms: MessagesSquare,
  calls: Phone,
  'comms-inbox': MessagesSquare,
  'comms-numbers': Hash,
  // Marketing
  marketing: Megaphone,
  'marketing-campaigns': Megaphone,
  'marketing-audiences': UsersRound,
  'marketing-leads': Inbox,
  'marketing-performance': ChartNoAxesCombined,
  // Support
  support: Headset,
  'support-cases': Ticket,
  'support-queue-workbench': ListOrdered,
  'support-service-levels-view': Timer,
  'support-reports': ChartBar,
  // Work
  field: Wrench,
  work: ClipboardList,
  schedule: CalendarClock,
  resources: Layers,
  locations: MapPin,
  assets: Package,
  // Finance
  finance: CircleDollarSign,
  'finance-catalog': Tags,
  'finance-subscriptions': Repeat,
  'finance-quotes': FileText,
  'finance-invoices': Receipt,
  'finance-payments': Banknote,
  'finance-costs': Scale,
  'finance-expenses': Wallet,
  'finance-economics': TrendingUp,
  'finance-reports': ChartColumn,
  'finance-planning': Calculator,
  // Automations
  automations: Zap,
  'automation-rules': Workflow,
  'automation-activity': ListTree,
  'automation-messages': Mail,
  // AI
  ai: Bot,
  'ai-agents': Bot,
  'ai-deployments': RadioTower,
  'ai-tools': Wrench,
  'ai-activity': History,
  'ai-evaluations': ClipboardCheck,
  // Studio
  studio: Globe,
  'studio-website': PanelTop,
  'studio-app': Palette,
  'studio-portal': PanelsTopLeft,
  'studio-forms': FormInput,
  'studio-templates': LayoutTemplate,
  // Reached from Home and each workspace's Insights, never a row of its own.
  insights: ChartColumn,
  settings: Settings,
};

/** Every item the projection can produce: the areas, the workspace rows and the Administration destinations. */
export const NAV_ICONS: Record<string, LucideIcon> = {
  ...AREA_ICONS,
  'workspace-dashboard': Gauge,
  'workspace-configuration': Settings,
  // Studio's creation context in the unified layout (ADR-056).
  'studio-experiences': LayoutTemplate,
  // Workspace rows share their icons across sidebar, rail, phone Menu and Dashboard cards.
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
  'platform-navigation-design': PanelLeft,
};

/**
 * The key a row's icon is drawn from. A row a layout made unique to its group (`{group}/{key}`)
 * keeps its own key's icon.
 */
export function navIconKey(key: string): string {
  return key in NAV_ICONS ? key : key.slice(key.lastIndexOf('/') + 1);
}

/** The icon for a projection key, or undefined for a row that draws none. */
export function navIcon(key: string): LucideIcon | undefined {
  return NAV_ICONS[navIconKey(key)];
}

/**
 * Glyphs deliberately shared by rows that can be on screen together, each with its reason. A
 * workspace's identity glyph (its heading in the contextual layout, its row on Home) may repeat its
 * landing page's, because the landing page is that workspace.
 */
export const SHARED_NAV_ICONS: readonly { keys: readonly string[]; reason: string }[] = [
  { keys: ['workspace-configuration', 'settings'], reason: 'A workspace’s Settings and the organization’s Settings are the same kind of place.' },
  { keys: ['workspace-dashboard', 'platform-overview'], reason: 'Every landing page shares the Dashboard glyph.' },
  { keys: ['platform-group-infrastructure', 'platform-link-ai-runtime'], reason: 'The AI answering link is a way into Infrastructure, not a second destination.' },
];
