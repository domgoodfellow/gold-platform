'use client';

import Link from 'next/link';
import { Children, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ConfigureItem } from '@/lib/navigation/workspaces';
import { SUPPORT_MODE_LABELS, useSupportToggle, type SupportMode } from '../panels/workspace-right-rail';
import { Button } from './button';

/**
 * A panel's ⋯: everything that can be done with what the panel holds and is not its main action. It is
 * always the last control in the panel's bar, and in one order: the panel's own actions (`children`,
 * as `DropdownMenuItem`s), links to its other views, what the side panel shows about it, then its
 * settings. Settings are the registered doors the member may open (`workspaceConfigureDoors`), so it
 * holds no path of its own. With nothing to offer it draws nothing.
 *
 * A dialog a row opens belongs beside this menu, not inside it: the menu closes as the row is chosen.
 */
export function PanelMenu({ label, children, links = [], modes = [], settings = [] }: {
  /** Names the menu for assistive technology: "More for Contacts". */
  label: string;
  children?: ReactNode;
  links?: readonly { key: string; label: string; href: string }[];
  modes?: readonly Exclude<SupportMode, 'configure'>[];
  settings?: readonly ConfigureItem[];
}) {
  const acts = Children.toArray(children).length > 0 || links.length > 0 || modes.length > 0;
  if (!acts && settings.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" tone="secondary" aria-label={label} title="More"><MoreHorizontal aria-hidden /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-52">
        {children}
        {links.map((item) => <DropdownMenuItem key={item.key} asChild><Link href={item.href}>{item.label}</Link></DropdownMenuItem>)}
        {modes.map((mode) => <ModeRow key={mode} mode={mode} />)}
        {settings.length ? (
          <DropdownMenuGroup aria-label="Settings">
            {acts ? <DropdownMenuSeparator /> : null}
            <DropdownMenuLabel className="text-xs font-medium text-muted">Settings</DropdownMenuLabel>
            {settings.map((item) => <DropdownMenuItem key={item.key} asChild><Link href={item.href}>{item.label}</Link></DropdownMenuItem>)}
          </DropdownMenuGroup>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModeRow({ mode }: { mode: Exclude<SupportMode, 'configure'> }) {
  const { active, toggle } = useSupportToggle(mode);
  const { label } = SUPPORT_MODE_LABELS[mode];
  return <DropdownMenuItem onSelect={toggle}>{active ? `Close ${label}` : label}</DropdownMenuItem>;
}
