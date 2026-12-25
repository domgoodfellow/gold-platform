'use client';

import { useEffect, useRef, useState } from 'react';
import { MarketingSection } from '@/components/marketing/marketing-page';
import { ConnectedStage } from '@/features/visual-composition/connected-stage';
import { CompositionMotion, MOTION_REFRESH_EVENT } from '@/features/visual-composition/motion-controller';
import { readConnectedDocument, type ConnectedDocument } from '@/lib/domain/public-site/connected-sections';
import { startingConnectedDocument } from '@/lib/domain/public-site/visual-documents';
import { NETWORK_LAB_SOURCE, NETWORK_PREVIEW_SOURCE } from './composition-lab-state';

type NetworkState = { document: ConnectedDocument; progress: number | null; still: boolean };

/**
 * Development-only: connected sections inside GildOps' real marketing frame, for the network lab
 * (`/dev/compositions/network`) to drive through an iframe. The document arrives by `postMessage` and
 * is validated with the stored schema before it is drawn; anything invalid is ignored.
 *
 * When following the scroll, room above and below lets the gold set out and arrive.
 */
export function NetworkPreview({ initial }: { initial: { progress: number | null; still: boolean } }) {
  const [state, setState] = useState<NetworkState>(() => ({ document: startingConnectedDocument(), ...initial }));
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.source !== NETWORK_LAB_SOURCE) return;
      const document = readConnectedDocument(event.data.document);
      if (!document) return;
      const progress = typeof event.data.progress === 'number' ? event.data.progress : null;
      setState({ document, progress, still: event.data.still === true });
    };
    window.addEventListener('message', receive);
    window.parent?.postMessage({ source: NETWORK_PREVIEW_SOURCE, ready: true }, window.location.origin);
    return () => window.removeEventListener('message', receive);
  }, []);

  useEffect(() => {
    window.dispatchEvent(new Event(MOTION_REFRESH_EVENT));
  }, [state]);

  useEffect(() => {
    let reported = '';
    const timer = window.setInterval(() => {
      const element = stage.current?.querySelector<HTMLElement>('[data-motion-stage]');
      if (!element) return;
      const value = getComputedStyle(element).getPropertyValue('--vc-progress').trim();
      if (value !== reported && window.parent !== window) {
        reported = value;
        window.parent.postMessage({ source: NETWORK_PREVIEW_SOURCE, progress: Number(value) }, window.location.origin);
      }
    }, 120);
    return () => window.clearInterval(timer);
  }, []);

  const following = state.progress === null && !state.still;
  return (
    <div data-marketing-home data-marketing-page data-composition-preview>
      {following ? <div aria-hidden className="h-[70vh]" /> : null}
      <div ref={stage}>
        <MarketingSection kind="connected">
          <ConnectedStage id="lab" document={state.document} progress={state.progress ?? undefined} still={state.still} />
        </MarketingSection>
      </div>
      {following ? <div aria-hidden className="h-[110vh]" /> : null}
      <CompositionMotion />
    </div>
  );
}
