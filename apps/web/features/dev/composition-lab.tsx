'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Button } from '@/components/controls/button';
import { ErrorText, TextArea } from '@/components/controls/inputs';
import { exportVisualDocument, importVisualDocument, VisualDocumentSchema, type VisualDocument } from '@/lib/domain/public-site/visual-document';
import { CompositionEditor } from '@/features/studio/website/composition-editor';
import { Choice, Group, Range, Toggle } from '@/features/studio/website/composition-controls';
import { LAB_SOURCE, labDocument, labSlot, PREVIEW_SOURCE, type LabDocument } from './composition-lab-state';

/** Preview widths: the reference widths the composition is checked at. `0` fills the lab. */
export const WIDTHS = [0, 390, 768, 1280, 1440, 1920, 2200, 2560] as const;

/**
 * Development-only: the composition lab. It edits a visual document with the same editor Studio uses,
 * and the preview frame (`/dev/compositions/preview`) validates and draws it inside GildOps' real
 * marketing frame. The preview width is a real viewport width, so media queries, container queries
 * and fluid type behave as they will on a screen that size. Documents can be exported and imported
 * as files, exactly as Studio does.
 */
export function CompositionLab() {
  const [mode, setMode] = useState<LabDocument>('assembly');
  const [documents, setDocuments] = useState<Record<LabDocument, VisualDocument>>(() => ({ assembly: labDocument('assembly'), repair: labDocument('repair'), continuity: labDocument('continuity') }));
  const [revision, setRevision] = useState(0);
  const [manual, setManual] = useState(false);
  const [progress, setProgress] = useState(0.5);
  const [still, setStill] = useState(false);
  const [width, setWidth] = useState<number>(0);
  const [fit, setFit] = useState(true);
  const [shown, setShown] = useState<number | null>(null);
  const [incoming, setIncoming] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  const document = documents[mode];
  const problem = VisualDocumentSchema.safeParse(document);

  const send = useCallback(() => {
    if (!problem.success) return;
    frame.current?.contentWindow?.postMessage(
      { source: LAB_SOURCE, document: problem.data, progress: manual ? progress : null, still },
      window.location.origin,
    );
  }, [problem, manual, progress, still]);

  useEffect(send, [send]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.source !== PREVIEW_SOURCE) return;
      if (event.data.ready) send();
      if (typeof event.data.progress === 'number') setShown(event.data.progress);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [send]);

  const replace = (next: VisualDocument) => {
    setDocuments((current) => ({ ...current, [mode]: next }));
  };
  const reset = () => {
    replace(labDocument(mode));
    setRevision((value) => value + 1);
    setManual(false);
    setProgress(0.5);
    setStill(false);
  };
  const exportFile = () => {
    const url = URL.createObjectURL(new Blob([exportVisualDocument(document)], { type: 'application/json' }));
    const link = window.document.createElement('a');
    link.href = url;
    link.download = `${document.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'composition'}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const importFile = () => {
    const result = importVisualDocument(incoming);
    if ('error' in result) { setImportError(result.error); return; }
    setImportError(null);
    setIncoming('');
    const next = labSlot(result.document);
    setDocuments((current) => ({ ...current, [next]: result.document }));
    setMode(next);
    setRevision((value) => value + 1);
  };

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground md:flex-row">
      <aside className="flex max-h-[45dvh] shrink-0 flex-col gap-6 overflow-y-auto border-b border-border p-5 md:max-h-none md:w-80 md:border-r md:border-b-0" aria-label="Composition controls">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold">Composition lab</h1>
          <Button tone="secondary" size="small" onClick={reset}>Reset</Button>
        </header>

        <Group title="Preview">
          <Choice id="mode" label="Document" value={mode} options={[{ value: 'assembly', label: 'Homepage opening' }, { value: 'repair', label: 'Dialer opening' }, { value: 'continuity', label: 'Structural continuity' }]} onChange={(value) => setMode(value as LabDocument)} />
          <Toggle id="manual" label="Set progress by hand" checked={manual} onChange={setManual} />
          {manual ? (
            <Range id="progress" label="Progress" value={progress} min={0} max={1} step={0.005} onChange={setProgress} format={(value) => value.toFixed(2)} />
          ) : (
            <p className="text-sm text-muted">Scroll the preview. Progress {shown === null ? '–' : shown.toFixed(2)}</p>
          )}
          <Toggle id="still" label="Finished, as with reduced motion" checked={still} onChange={setStill} />
          <Choice id="preview-width" label="Preview width" value={String(width)} options={WIDTHS.map((value) => ({ value: String(value), label: value ? `${value}px` : 'Fill the lab' }))} onChange={(value) => setWidth(Number(value))} />
          {width ? <Toggle id="fit" label="Scale to fit" checked={fit} onChange={setFit} /> : null}
          {problem.success ? null : <ErrorText>{problem.error.issues[0]?.message}</ErrorText>}
        </Group>

        <CompositionEditor key={`${mode}-${revision}`} document={document} onChange={replace} />

        <Group title="File">
          <div><Button tone="secondary" size="small" onClick={exportFile} disabled={!problem.success}>Export</Button></div>
          <TextArea aria-label="Composition to import" rows={4} className="font-mono text-xs" value={incoming} onChange={(event) => setIncoming(event.target.value)} />
          <div><Button tone="secondary" size="small" onClick={importFile} disabled={!incoming.trim()}>Import</Button></div>
          <ErrorText>{importError}</ErrorText>
        </Group>
      </aside>

      <LabPreview width={width} fit={fit} frame={frame} address={`/dev/compositions/preview?mode=${mode}`} />
    </div>
  );
}

/** The preview frame at a chosen viewport width, scaled to fit the lab if asked. `address` seeds its first state only. */
export function LabPreview({ width, fit, frame, address }: { width: number; fit: boolean; frame: RefObject<HTMLIFrameElement | null>; address: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setRoom({ width: entry!.contentRect.width, height: entry!.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = width && fit && room.width ? Math.min(1, room.width / width) : 1;
  // The address only seeds the first state; the lab sends every change after that.
  const [source] = useState(address);
  return (
    <div ref={host} className="relative min-h-0 min-w-0 flex-1 overflow-auto bg-secondary">
      <div style={width ? { width: width * scale, height: room.height } : { width: '100%', height: '100%' }}>
        <iframe
          ref={frame}
          title="Composition preview"
          src={source}
          className="block border-0 bg-background"
          style={width ? { width, height: room.height / scale, transform: `scale(${scale})`, transformOrigin: 'top left' } : { width: '100%', height: '100%' }}
        />
      </div>
    </div>
  );
}
