'use client';

import { createContext, useContext } from 'react';
import type { DialerQueueEntry } from '@/lib/application/communications/dialer-queue';

/** What Call back in call history asks the Dialer to prepare: a call list entry, or only the number. */
export type DialerReturnTarget = { entry: DialerQueueEntry } | { number: string };

/**
 * The Dialer's own way to prepare a return call from inside its call history pane, without
 * leaving the page: the history's filters, the selection elsewhere and any call stay as they are.
 * Preparing never places a call, and nothing is prepared while a call is live. Absent outside the
 * Dialer, where call history offers no Call back.
 */
export type DialerReturn = { live: boolean; callBack: (target: DialerReturnTarget) => void };

export const DialerReturnContext = createContext<DialerReturn | null>(null);

export function useDialerReturn(): DialerReturn | null {
  return useContext(DialerReturnContext);
}
