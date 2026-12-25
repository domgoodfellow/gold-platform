'use client';

import { useState } from 'react';
import { Button } from '@/components/controls/button';
import { ErrorText } from '@/components/controls/inputs';
import { anchorsOf, exportConnectedDocument, type ConnectedDocument } from '@/lib/domain/public-site/connected-sections';
import { VISUAL_BREAKPOINTS, type VisualBreakpoint } from '@/lib/domain/public-site/visual-document';
import {
  allComponents, describeWaypoint, pointName, renameDocument, setOrigin, setPathStyle, setPathWidth, setSpan, type Edit,
} from '@/features/visual-composition/connected-authoring';
import { Choice, Group, Range, Text, Toggle } from './composition-controls';

const WIDTH_NAMES: Record<VisualBreakpoint, string> = { compact: 'Narrow', medium: 'Medium', wide: 'Wide' };

/** Downloads the document as the file `importConnectedDocument` reads back. */
export function downloadConnected(document: ConnectedDocument) {
  const url = URL.createObjectURL(new Blob([exportConnectedDocument(document)], { type: 'application/json' }));
  const link = window.document.createElement('a');
  link.href = url;
  link.download = `${document.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'connected-sections'}.json`;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * Connected sections in Studio's inspector, and in the development lab: the network as a list of
 * lines, each with its route in words, its look (gold or crack) and the widths it is drawn at;
 * where the gold sets out; and how wide each component is. Routes themselves are edited in the file.
 */
export function ConnectedSectionsEditor({ document, onChange }: { document: ConnectedDocument; onChange: (document: ConnectedDocument) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  const apply = (edit: Edit) => {
    if ('error' in edit) { setProblem(edit.error); return; }
    setProblem(null);
    onChange(edit.document);
  };
  const components = allComponents(document);
  const origin = components.find((component) => component.id === document.motion.origin.component);

  return (
    <div className="grid gap-6" data-part="connected">
      <Group title="Sections">
        <Text id="cs-name" label="Name" value={document.name} onChange={(value) => apply(renameDocument(document, value))} />
      </Group>

      <Group title="Gold">
        <Choice id="cs-origin" label="Gold starts from" value={document.motion.origin.component} options={components.map((component) => ({ value: component.id, label: component.label }))} onChange={(value) => apply(setOrigin(document, value))} />
        {origin ? (
          <Choice id="cs-origin-point" label="At" value={document.motion.origin.point} options={anchorsOf(origin).map((point) => ({ value: point, label: pointName(point) }))} onChange={(value) => apply(setOrigin(document, origin.id, value as never))} />
        ) : null}
      </Group>

      <Group title="Lines">
        <ul className="grid gap-5" aria-label="Lines">
          {document.network.paths.map((path) => (
            <li key={path.id} className="grid gap-3" role="group" aria-label={path.label}>
              <p className="text-sm font-medium">{path.label}</p>
              <Choice id={`cs-style-${path.id}`} label="Drawn as" value={path.style} options={[{ value: 'gold', label: 'Gold' }, { value: 'crack', label: 'Crack' }]} onChange={(value) => apply(setPathStyle(document, path.id, value as 'gold' | 'crack'))} />
              {VISUAL_BREAKPOINTS.map((breakpoint) => (
                <Toggle key={breakpoint} id={`cs-width-${path.id}-${breakpoint}`} label={WIDTH_NAMES[breakpoint]} checked={path.widths.includes(breakpoint)} onChange={(drawn) => apply(setPathWidth(document, path.id, breakpoint, drawn))} />
              ))}
              <ol className="grid list-decimal gap-1 pl-5 text-sm text-muted" aria-label={`${path.label} route`}>
                {path.points.map((waypoint, index) => <li key={index}>{describeWaypoint(document, waypoint)}</li>)}
              </ol>
            </li>
          ))}
        </ul>
      </Group>

      <Group title="Components">
        {components.map((component) => (
          <div key={component.id} className="grid gap-2" role="group" aria-label={component.label}>
            <p className="text-sm font-medium">{component.label}</p>
            <Range id={`cs-span-medium-${component.id}`} label="Medium columns" value={component.span.medium} min={1} max={12} step={1} format={String} onChange={(value) => apply(setSpan(document, component.id, 'medium', value))} />
            <Range id={`cs-span-wide-${component.id}`} label="Wide columns" value={component.span.wide} min={1} max={12} step={1} format={String} onChange={(value) => apply(setSpan(document, component.id, 'wide', value))} />
          </div>
        ))}
      </Group>

      <ErrorText>{problem}</ErrorText>
      <div><Button type="button" tone="secondary" size="small" onClick={() => downloadConnected(document)}>Export</Button></div>
    </div>
  );
}
