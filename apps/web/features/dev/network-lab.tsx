'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/controls/button';
import { ErrorText, TextArea } from '@/components/controls/inputs';
import { ConnectedDocumentSchema, importConnectedDocument, type ConnectedDocument } from '@/lib/domain/public-site/connected-sections';
import { startingConnectedDocument } from '@/lib/domain/public-site/visual-documents';
import { ConnectedSectionsEditor } from '@/features/studio/website/connected-sections-editor';
import { Choice, Group, Range, Toggle } from '@/features/studio/website/composition-controls';
import { LabPreview, WIDTHS } from './composition-lab';
import { NETWORK_LAB_SOURCE, NETWORK_PREVIEW_SOURCE } from './composition-lab-state';

/**
 * Development-only: the shared geometry network lab. It edits connected sections with the same
 * inspector Studio uses, and its preview frame (`/dev/compositions/network/preview`) validates and draws
 * them in GildOps' marketing frame at a true viewport width. Files export and import as in Studio.
 */
export function NetworkLab() {
  const [document, setDocument] = useState<ConnectedDocument>(startingConnectedDocument);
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

  const problem = ConnectedDocumentSchema.safeParse(document);
  const send = useCallback(() => {
    if (!problem.success) return;
    frame.current?.contentWindow?.postMessage(
      { source: NETWORK_LAB_SOURCE, document: problem.data, progress: manual ? progress : null, still },
      window.location.origin,
    );
  }, [problem, manual, progress, still]);

  useEffect(send, [send]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.data?.source !== NETWORK_PREVIEW_SOURCE) return;
      if (event.data.ready) send();
      if (typeof event.data.progress === 'number') setShown(event.data.progress);
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [send]);

  const reset = () => {
    setDocument(startingConnectedDocument());
    setRevision((value) => value + 1);
    setManual(false);
    setProgress(0.5);
    setStill(false);
  };
  const importFile = () => {
    const result = importConnectedDocument(incoming);
    if ('error' in result) { setImportError(result.error); return; }
    setImportError(null);
    setIncoming('');
    setDocument(result.document);
    setRevision((value) => value + 1);
  };

  return (
    <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground md:flex-row">
      <aside className="flex max-h-[45dvh] shrink-0 flex-col gap-6 overflow-y-auto border-b border-border p-5 md:max-h-none md:w-80 md:border-r md:border-b-0" aria-label="Network controls">
        <header className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold">Network lab</h1>
          <Button tone="secondary" size="small" onClick={reset}>Reset</Button>
        </header>

        <Group title="Preview">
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

        <ConnectedSectionsEditor key={revision} document={document} onChange={setDocument} />

        <Group title="File">
          <TextArea aria-label="Connected sections to import" rows={4} className="font-mono text-xs" value={incoming} onChange={(event) => setIncoming(event.target.value)} />
          <div><Button tone="secondary" size="small" onClick={importFile} disabled={!incoming.trim()}>Import</Button></div>
          <ErrorText>{importError}</ErrorText>
        </Group>
      </aside>

      <LabPreview width={width} fit={fit} frame={frame} address="/dev/compositions/network/preview" />
    </div>
  );
}
