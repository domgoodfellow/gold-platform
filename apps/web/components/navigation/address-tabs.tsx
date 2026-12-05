'use client';

import type { ComponentProps } from 'react';
import { Tabs } from '@gold/ui/components/tabs';

/**
 * The shared `Tabs`, with the chosen tab kept in the address (`?{param}=`), so a section survives
 * reload, can be linked to and stays chosen when a save refreshes the page. It records the choice
 * only; the page still reads the parameter and passes `defaultValue`. Without `param` it is the
 * plain `Tabs`, for a support panel that sits on another page's address.
 */
export function AddressTabs({ param, onValueChange, ...props }: ComponentProps<typeof Tabs> & { param?: string }) {
  return (
    <Tabs
      {...props}
      onValueChange={(value) => {
        onValueChange?.(value);
        if (!param) return;
        const url = new URL(window.location.href);
        url.searchParams.set(param, value);
        window.history.replaceState(window.history.state, '', url);
      }}
    />
  );
}
