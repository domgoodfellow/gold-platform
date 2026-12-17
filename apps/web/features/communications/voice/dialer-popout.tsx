'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownLeft, Phone } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { BrowserPhoneStatus, RingThisBrowser } from './browser-phone';
import { DialerPopoutContext, type PopoutBlocker, type PopoutCallDraft } from './dialer-popout-context';
import { NewCallForm } from './new-call-form';
import { useTelephoneDevice } from './telephone-device';
import { loadDialerAction } from '@/features/communications/voice/dialer-actions';

/**
 * The pop-out window: the same call form and the same live-call controls as the Dialer, drawn in a
 * separate browser window so a conversation can carry on beside other work. Only the controls move
 * windows; the organization layout retains the one telephone connection, so opening, closing or
 * returning never touches the call.
 */
export function DialerPopoutProvider({ organizationId, children }: { organizationId: string; children: ReactNode }) {
  const { activeCall, incoming } = useTelephoneDevice();
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [draft, setDraft] = useState<PopoutCallDraft | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [inlineHost, setInlineHost] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadedBlocker, setLoadedBlocker] = useState<PopoutBlocker | null>(null);
  // Bumped when the main window chooses someone else, so the form starts again from the new draft.
  const [drafts, setDrafts] = useState(0);
  const opener = useRef<HTMLElement | null>(null);
  const draftRef = useRef<PopoutCallDraft | undefined>(undefined);
  const popupWindow = useRef<Window | null>(null);
  const updateDraft = useCallback((next: { toNumber: string; phoneNumberId: string }) => {
    if (draftRef.current) draftRef.current = { ...draftRef.current, ...next };
    setDraft((previous) => previous && (previous.toNumber !== next.toNumber || previous.phoneNumberId !== next.phoneNumberId) ? { ...previous, ...next } : previous);
  }, []);

  const close = useCallback(() => setContainer(null), []);
  const follow = useCallback((next: PopoutCallDraft) => {
    if (!popupWindow.current || popupWindow.current.closed) return;
    draftRef.current = { ...next };
    setDraft(next);
    setLoading(false);
    setDrafts((count) => count + 1);
  }, []);
  const open = useCallback((draft?: PopoutCallDraft) => {
    if (popupWindow.current && !popupWindow.current.closed) {
      popupWindow.current.focus();
      return;
    }
    const child = window.open('about:blank', '_blank', 'popup,width=420,height=680,resizable=yes,scrollbars=yes');
    if (!child) {
      setError('Allow pop-ups for GildOps to open the dialer in a separate window.');
      return;
    }
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    child.document.title = 'GildOps — Dialer';
    child.document.documentElement.lang = document.documentElement.lang;
    child.document.documentElement.className = document.documentElement.className;
    child.document.body.className = 'flex min-h-screen flex-col bg-background text-foreground antialiased';
    child.document.body.setAttribute('data-brand', '');
    const base = child.document.createElement('base');
    base.href = document.baseURI;
    child.document.head.append(base);
    setError(null);
    setLoadedBlocker(null);
    draftRef.current = draft ? { ...draft } : undefined;
    popupWindow.current = child;
    setDraft(draft);
    setContainer(child.document.body);
    setLoading(!draft);
    if (!draft) {
      void loadDialerAction(organizationId).then(options => {
        if (popupWindow.current !== child || child.closed) return;
        const next = { numbers: options.numbers, defaultNumber: options.defaultNumber, toNumber: '', phoneNumberId: '', manualDialing: options.manualDialing ?? false };
        draftRef.current = next;
        setDraft(next);
        setLoadedBlocker(options.blocker ? { kind: options.blocker.kind, reason: options.blocker.reason, setup: options.setup } : null);
        setLoading(false);
      }).catch(() => {
        if (popupWindow.current !== child || child.closed) return;
        setLoadedBlocker({ kind: 'unavailable', reason: 'Calling options could not be loaded. Close and reopen the dialer to retry.' });
        setLoading(false);
      });
    }
  }, [organizationId]);

  useEffect(() => {
    const child = popupWindow.current;
    if (!container || !child) return;
    // Brand styles live inside the organization shell, and new CSS may arrive on navigation.
    const copies = new Map<Element, Node>();
    const syncStyles = () => {
      const originals = new Set(document.querySelectorAll('style, link[rel="stylesheet"]'));
      for (const [original, copy] of copies) {
        if (!originals.has(original)) {
          copy.parentNode?.removeChild(copy);
          copies.delete(original);
        }
      }
      for (const original of originals) {
        const previous = copies.get(original);
        if (previous?.isEqualNode(original)) continue;
        const copy = original.cloneNode(true);
        if (previous) previous.parentNode?.replaceChild(copy, previous);
        else child.document.head.append(copy);
        copies.set(original, copy);
      }
      child.document.documentElement.className = document.documentElement.className;
      child.document.documentElement.style.cssText = document.documentElement.style.cssText;
      const appearance = document.querySelector('[data-account-appearance]');
      if (appearance) {
        for (const attribute of ['data-visual-system', 'data-visual-preset', 'data-appearance', 'data-density', 'data-motion', 'style']) {
          const value = appearance.getAttribute(attribute);
          if (value === null) child.document.body.removeAttribute(attribute);
          else child.document.body.setAttribute(attribute, value);
        }
      }
    };
    syncStyles();
    const observer = new MutationObserver(syncStyles);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true, attributes: true });
    const brand = document.querySelector('[data-brand]');
    if (brand) observer.observe(brand, { childList: true, attributes: true });
    const appearance = document.querySelector('[data-account-appearance]');
    if (appearance && appearance !== brand) observer.observe(appearance, { attributes: true });
    const themeObserver = new MutationObserver(syncStyles);
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    child.addEventListener('pagehide', close);
    const closeWithHost = () => child.close();
    window.addEventListener('pagehide', closeWithHost);
    child.focus();
    child.document.querySelector<HTMLInputElement>('input[type="tel"]')?.focus();
    return () => {
      observer.disconnect();
      themeObserver.disconnect();
      child.removeEventListener('pagehide', close);
      window.removeEventListener('pagehide', closeWithHost);
      child.close();
      if (popupWindow.current === child) popupWindow.current = null;
      const draft = draftRef.current;
      if (draft) draft.onReturn?.({ toNumber: draft.toNumber, phoneNumberId: draft.phoneNumberId });
      draftRef.current = undefined;
      const returnFocus = opener.current?.isConnected
        ? opener.current
        : document.querySelector<HTMLElement>('[data-dialer-popout-trigger]');
      returnFocus?.focus();
    };
  }, [container, close]);

  const blocker = loadedBlocker ?? draft?.blocker ?? null;
  return (
    <DialerPopoutContext.Provider value={{ container, error, open, close, follow, updateDraft, inlineHost, setInlineHost }}>
      {children}
      {container ? createPortal(
        <>
          <header className="order-1 flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <h1 className="flex items-center gap-2 text-base font-semibold"><Phone aria-hidden className="size-4" /> Dialer</h1>
            <Button tone="secondary" size="small" onClick={close}><ArrowDownLeft aria-hidden /> Return to GildOps</Button>
          </header>
          {!activeCall && !incoming ? (
            <main className="order-2 flex flex-col gap-4 p-4">
              <RingThisBrowser />
              <BrowserPhoneStatus />
              {loading ? <p role="status" className="text-sm text-muted">Loading calling options…</p> : null}
              {blocker ? (
                <div role="status" data-state={blocker.kind} className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
                  <p id="dialer-window-readiness" className="min-w-0 flex-1">{blocker.reason}</p>
                  {/* Opens beside the main window: this window only holds the dialer. */}
                  {blocker.setup ? <a href={blocker.setup.href} target="_blank" rel="noreferrer" className="underline underline-offset-4">{blocker.setup.label}</a> : null}
                </div>
              ) : null}
              {draft && draft.manualDialing === false && !draft.toNumber && !blocker ? (
                <p className="text-sm text-muted">Select a contact from the call list in GildOps.</p>
              ) : draft ? (
                <NewCallForm
                  key={`${organizationId}:${drafts}`}
                  organizationId={organizationId}
                  presentation="window"
                  destination={draft.manualDialing === false && !blocker ? 'contact' : 'entry'}
                  numbers={draft.numbers}
                  defaultNumber={draft.defaultNumber}
                  toNumber={draft.toNumber}
                  phoneNumberId={draft.phoneNumberId}
                  customerId={draft.customerId}
                  customerName={draft.customerName}
                  callTaskId={draft.callTaskId}
                  blockedReason={blocker?.reason}
                  blockedDescriptionId={blocker ? 'dialer-window-readiness' : undefined}
                />
              ) : null}
            </main>
          ) : null}
          <p className="order-3 mt-auto px-4 py-3 text-xs text-muted">Keep the main GildOps window open while calling.</p>
        </>, container,
      ) : null}
    </DialerPopoutContext.Provider>
  );
}
