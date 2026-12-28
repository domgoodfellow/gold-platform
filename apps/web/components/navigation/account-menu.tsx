'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useRef } from 'react';
import { BookOpen, ChevronRight, ChevronUp, CircleHelp, History, LifeBuoy, ListChecks, LogOut, Settings } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar';
import { cx } from '@/components/class-names';
import { useOptionalWorkspaceRail } from '@/components/panels/workspace-right-rail';
import { organizationIdFromPath } from '@/lib/route/platform-context';
import { settingsLandingHref } from '@/lib/route/settings';

/**
 * The truthful, shared person/session menu, one implementation for every shell's sidebar footer.
 * Represents the PERSON, not where they are operating — switching business is `ContextSwitcher`'s
 * job, and GildOps staff reach Administration from GildOps' own navigation. It holds Settings (which
 * opens the contextual Settings sidebar, so there is no second Account or Profile entry), Help &
 * documentation (how to use GildOps), Contact GildOps Support (a request to the platform provider,
 * not the business's own Support workspace), and Sign out. Help and Contact are business-scoped
 * pages, so they appear only where a business is in context. It is also where the header's former
 * utilities live, at every width: Setup while the business is not launched, and Activity and Help
 * for this page, which open their panels beside the page rather than leaving it. The shell decides
 * which panels exist (ADR-053, ADR-070), so a row is offered only where its panel is. It holds no preference of its own: the sidebar's navigation is chosen in Settings ›
 * Appearance › Sidebar navigation, which Settings opens.
 */

type AccountMenuProps = {
  /** The signed-in Supabase Auth email. Every caller resolves it the same way: `db.auth.getUser()`. */
  email: string;
  displayName?: string;
  role?: string;
  signOutAction: () => Promise<void>;
  /** A locked organization keeps one Settings destination, Plan & usage, as its recovery route. */
  locked?: boolean;
  /** Present only while the business is in SETUP: what still blocks launch, null when that could not be read. */
  setup?: { required: number | null };
};

type PanelRow = 'activity' | 'help';

function AccountMenuContent({ email, signOutAction, locked = false, displayName, setup, onOpenPanel }: AccountMenuProps & { onOpenPanel: (panel: PanelRow) => void }) {
  const rail = useOptionalWorkspaceRail();
  // The business being left, so Settings, Help and Contact open for the right one. Read from the path
  // rather than passed in: this menu is shared by shells that have no organization at all.
  const pathname = usePathname();
  const from = organizationIdFromPath(pathname);
  const settingsHref = locked && from ? `/organizations/${from}/settings/plan` : settingsLandingHref(from);

  return (
    <>
      <DropdownMenuLabel className="flex items-center gap-3 font-normal">
        <Avatar className="size-8 rounded-lg">
          <AvatarFallback className="rounded-lg">{email.charAt(0).toUpperCase()}</AvatarFallback>
        </Avatar>
        <div className="grid min-w-0 flex-1 text-sm leading-tight">
          <span className="truncate font-medium">{displayName || 'Account'}</span>
          <span className="truncate text-xs text-muted-foreground">{email}</span>
        </div>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      {setup && from ? (
        <DropdownMenuItem asChild>
          <Link href={`/organizations/${from}/setup`}>
            <ListChecks />Finish setup
            {setup.required ? <span className="ml-auto text-xs tabular-nums text-muted-foreground">{setup.required} left</span> : null}
          </Link>
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem asChild><Link href={settingsHref}><Settings />Settings</Link></DropdownMenuItem>
      {rail?.organizationActivity ? <DropdownMenuItem onSelect={() => onOpenPanel('activity')}><History />Activity</DropdownMenuItem> : null}
      {from ? (
        <>
          <DropdownMenuSeparator />
          {rail?.organizationHelp ? <DropdownMenuItem onSelect={() => onOpenPanel('help')}><CircleHelp />Help for this page</DropdownMenuItem> : null}
          <DropdownMenuItem asChild><Link href={`/organizations/${from}/help`}><BookOpen />Help &amp; documentation</Link></DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href={`/organizations/${from}/help/contact?from=${encodeURIComponent(pathname)}`}><LifeBuoy />Contact GildOps Support</Link>
          </DropdownMenuItem>
        </>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" onClick={() => { void signOutAction(); }}><LogOut />Sign out</DropdownMenuItem>
    </>
  );
}

/**
 * The `Sidebar`-footer trigger, for use inside a desktop/tablet sidebar. Collapsed, the menu opens
 * to the right, beside the icon rail; expanded, it opens above its own trigger, attached to the
 * footer it sits in, rather than floating off to the side of a full-width row.
 */
export function AccountMenu({ email, signOutAction, locked, displayName, role, setup }: AccountMenuProps) {
  const { isMobile, state, setOpenMobile, closeOverlay, mobileTriggerRef } = useSidebar();
  const rail = useOptionalWorkspaceRail();
  const trigger = useRef<HTMLButtonElement>(null);
  // The panel opens once the menu has let go of focus; opened any sooner, the closing menu would take it back.
  const chosen = useRef<PanelRow | null>(null);
  const openChosen = (event: Event) => {
    const panel = chosen.current;
    chosen.current = null;
    if (!panel || !rail) return;
    event.preventDefault();
    // On a phone the menu is inside the navigation sheet, which closes too, so focus returns to its control.
    const returnFocus = isMobile ? mobileTriggerRef.current : trigger.current;
    setOpenMobile(false);
    closeOverlay();
    if (panel === 'activity') rail.toggleActivity(returnFocus);
    else rail.toggleHelp(returnFocus);
  };
  const side = isMobile ? 'bottom' : state === 'collapsed' ? 'right' : 'top';

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              ref={trigger}
              data-account-menu=""
              size="lg"
              tooltip={email}
              className="group/account-menu data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <Avatar className="size-8 rounded-lg">
                <AvatarFallback className="rounded-lg">
                  {email.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{displayName || email}</span>
                <span className="truncate text-xs text-sidebar-foreground/70">{role || 'Personal settings'}</span>
              </div>
              {/* Points the way the menu opens, and turns over while it is open. */}
              {side === 'right' ? (
                <ChevronRight aria-hidden className="ml-auto size-4" />
              ) : (
                <ChevronUp aria-hidden className={cx('ml-auto size-4 transition-transform', side === 'bottom' ? 'rotate-180 group-data-[state=open]/account-menu:rotate-0' : 'group-data-[state=open]/account-menu:rotate-180')} />
              )}
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={side}
            align={side === 'top' ? 'center' : 'end'}
            sideOffset={8}
            onCloseAutoFocus={openChosen}
            className={cx('min-w-56', side === 'top' && 'w-(--radix-dropdown-menu-trigger-width)')}
          >
            <AccountMenuContent email={email} signOutAction={signOutAction} locked={locked} displayName={displayName} role={role} setup={setup} onOpenPanel={(panel) => { chosen.current = panel; }} />
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
