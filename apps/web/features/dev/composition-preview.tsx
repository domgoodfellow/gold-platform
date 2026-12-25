'use client';

import { useEffect, useRef, useState } from 'react';
import { MarketingSection } from '@/components/marketing/marketing-page';
import { DocumentStage, opensPage } from '@/features/visual-composition/document-stage';
import { CompositionMotion, MOTION_REFRESH_EVENT } from '@/features/visual-composition/motion-controller';
import { LightingController } from '@/features/visual-composition/lighting-controller';
import { readVisualDocument } from '@/lib/domain/public-site/visual-document';
import { LAB_SOURCE, PREVIEW_SOURCE, type LabState } from './composition-lab-state';
import { StartActions } from '@/features/marketing-site/start-actions';
import { offeringById } from '@/lib/marketing/content';

/**
 * Development-only: one visual document inside GildOps' real marketing frame, for the lab
 * (`/dev/compositions`) to drive through an iframe, so the lab's width control is a true viewport
 * width. The document arrives from the lab by `postMessage` and is validated with the same schema
 * as a stored one before it is drawn; anything invalid is ignored. `?mode=`, `?progress=` and
 * `?still=1` give a fixed state for screenshots.
 *
 * When following the scroll, room above and below lets the composition enter, assemble and leave.
 */
export function CompositionPreview({ initial }: { initial: LabState }) {
  const [state, setState] = useState<LabState>(initial);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.source !== LAB_SOURCE) return;
      const document = readVisualDocument(event.data.document);
      if (!document) return;
      const progress = typeof event.data.progress === 'number' ? event.data.progress : null;
      setState({ document, progress, still: event.data.still === true });
    };
    window.addEventListener('message', receive);
    window.parent?.postMessage({ source: PREVIEW_SOURCE, ready: true }, window.location.origin);
    return () => window.removeEventListener('message', receive);
  }, []);

  // A changed document moves nothing by itself; ask the controller to measure again.
  useEffect(() => {
    window.dispatchEvent(new Event(MOTION_REFRESH_EVENT));
  }, [state]);

  // Report the drawn progress to the lab, a few times a second at most.
  useEffect(() => {
    let reported = '';
    const timer = window.setInterval(() => {
      const element = stage.current?.querySelector<HTMLElement>('[data-motion-stage]');
      if (!element) return;
      const value = getComputedStyle(element).getPropertyValue('--vc-progress').trim();
      if (value !== reported && window.parent !== window) {
        reported = value;
        window.parent.postMessage({ source: PREVIEW_SOURCE, progress: Number(value) }, window.location.origin);
      }
    }, 120);
    return () => window.clearInterval(timer);
  }, []);

  const following = state.progress === null;
  return (
    <div data-marketing-home data-marketing-page data-composition-preview>
      {following ? <div aria-hidden className="h-[70vh]" /> : null}
      <div ref={stage}>
        <MarketingSection kind={opensPage(state.document) ? 'hero' : 'composition'}>
          <DocumentStage
            id="lab"
            document={state.document}
            progress={state.progress ?? undefined}
            still={state.still}
            // The lab stands in for a product page: the Dialer's own actions, where the words ask.
            pageActions={<StartActions offering={offeringById('dialer')!} />}
          />
        </MarketingSection>
      </div>
      {following ? <div aria-hidden className="h-[110vh]" /> : null}
      <CompositionMotion />
      <LightingController />
    </div>
  );
}
