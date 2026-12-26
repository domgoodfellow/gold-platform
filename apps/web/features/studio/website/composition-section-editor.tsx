'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import type { SectionOf } from '@/lib/domain/public-site/schema';
import type { CompositionTemplate } from '@/lib/domain/public-site/public-site';
import {
  applyOverrides, changedUnits, exportVisualDocument, OVERRIDE_UNITS, type OverrideUnit, type VisualDocument,
} from '@/lib/domain/public-site/visual-document';
import { writeWords } from '@/features/visual-composition/authoring';
import { Button } from '@/components/controls/button';
import { ErrorText } from '@/components/controls/inputs';
import type { compositionTemplateDocumentAction, saveCompositionTemplateAction } from './actions';
import { CompositionEditor } from './composition-editor';
import { Group, Range, Text, Toggle } from './composition-controls';

/** What Studio's composition inspector needs beyond the section: the business's templates and the canvas scrubber. */
export type CompositionStudio = {
  /** The piece selected on the canvas or here. */
  piece?: string | null;
  onPiece?: (piece: string | null) => void;
  templates: CompositionTemplate[];
  onTemplatesChange: (templates: CompositionTemplate[]) => void;
  /** The canvas holds every composition at this point; null shows them whole. */
  scrub: number | null;
  onScrub: (value: number | null) => void;
  /** The server actions, passed in so the editors never import server code themselves. */
  saveTemplate: typeof saveCompositionTemplateAction;
  templateDocument: typeof compositionTemplateDocumentAction;
};

const UNIT_NAMES: Record<OverrideUnit, string> = {
  name: 'name', canvas: 'boundaries', materials: 'materials', fragments: 'pieces', content: 'words and links',
  layouts: 'shapes', gold: 'gold', lighting: 'light', motion: 'motion',
};

/** The section with a changed document, recording which parts now differ from its template. */
export function editedComposition(section: SectionOf<'composition'>, document: VisualDocument): SectionOf<'composition'> {
  const overrides = section.source
    ? OVERRIDE_UNITS.filter((unit) => section.overrides.includes(unit) || changedUnits(section.document, document).includes(unit))
    : [];
  return { ...section, document, overrides };
}

/** The section with one of its lines written over on the page, or why it cannot be. */
export function writeLine(section: SectionOf<'composition'>, field: string, words: string): { section: SectionOf<'composition'> } | { error: string } {
  const result = writeWords(section.document, field, words);
  return 'error' in result ? result : { section: editedComposition(section, result.document) };
}

/** A file name from the composition's own name. */
export function compositionFileName(document: VisualDocument): string {
  return `${document.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'composition'}.json`;
}

/** Downloads a document as the file `importVisualDocument` reads back. */
export function downloadComposition(document: VisualDocument) {
  const url = URL.createObjectURL(new Blob([exportVisualDocument(document)], { type: 'application/json' }));
  const link = window.document.createElement('a');
  link.href = url;
  link.download = compositionFileName(document);
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * A composition section in Studio's inspector. The document is the business's own copy: editing it
 * changes this draft only. When it was made from a template, each part changed here is recorded as
 * an override, so updating to a newer template version keeps those parts and takes the rest.
 */
export function CompositionSectionEditor({ section, onChange, organizationId, studio }: {
  section: SectionOf<'composition'>;
  onChange: (section: SectionOf<'composition'>) => void;
  organizationId: string;
  studio: CompositionStudio;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState(section.document.name);
  const [pending, startTransition] = useTransition();
  const template = section.source ? studio.templates.find((entry) => entry.id === section.source!.templateId) ?? null : null;

  const edit = (document: VisualDocument) => onChange(editedComposition(section, document));

  const saveTemplate = (asVersion: boolean) => startTransition(async () => {
    const result = await studio.saveTemplate({
      organizationId, templateId: asVersion && template ? template.id : null,
      name: asVersion && template ? template.name : templateName, document: section.document,
    });
    if ('error' in result) { setProblem(result.error); return; }
    setProblem(null);
    studio.onTemplatesChange(result.templates);
    // The composition now matches the version just saved: it is pinned there with nothing of its own.
    onChange({ ...section, source: result.source, overrides: [] });
    toast.success(asVersion ? `Saved as version ${result.source.version}.` : 'Saved as a template.');
  });

  const update = () => startTransition(async () => {
    if (!section.source || !template) return;
    // The version it was made from too, to tell which of its words were changed here.
    const [result, pinned] = await Promise.all([
      studio.templateDocument({ organizationId, templateId: template.id, version: template.version }),
      studio.templateDocument({ organizationId, templateId: template.id, version: section.source.version }),
    ]);
    if ('error' in result) { setProblem(result.error); return; }
    if ('error' in pinned) { setProblem(pinned.error); return; }
    const applied = applyOverrides(result.document, section.document, section.overrides, pinned.document);
    if ('error' in applied) { setProblem(applied.error); return; }
    setProblem(null);
    onChange({ ...section, document: applied.document, source: { templateId: template.id, version: template.version } });
    toast.success(`Updated to version ${template.version}.`);
  });

  // A chosen piece is worked on by itself; everything else about the composition is a step back.
  if (studio.piece && studio.onPiece && section.document.fragments.some((fragment) => fragment.id === studio.piece)) {
    return (
      <div className="grid gap-4" data-part="composition">
        <div><Button type="button" tone="text" size="small" onClick={() => studio.onPiece?.(null)}>← {section.document.name}</Button></div>
        <CompositionEditor document={section.document} onChange={edit} piece={studio.piece} onPiece={studio.onPiece} only />
      </div>
    );
  }

  return (
    <div className="grid gap-6">
      <h3 className="font-semibold">Composition</h3>

      <Group title="Preview">
        <Toggle id="vc-scrub" label="Hold at a point" checked={studio.scrub !== null} onChange={(on) => studio.onScrub(on ? 0.5 : null)} />
        {studio.scrub !== null ? (
          <Range id="vc-scrub-progress" label="Progress" value={studio.scrub} step={0.005} format={(value) => value.toFixed(2)} onChange={studio.onScrub} />
        ) : null}
      </Group>

      <Group title="Template">
        {section.source ? (
          <>
            <p className="text-sm">
              {template ? `${template.name}, version ${section.source.version}` : `Version ${section.source.version} of a template`}
              {section.overrides.length ? `. Changed here: ${section.overrides.map((unit) => UNIT_NAMES[unit]).join(', ')}.` : '.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {template && template.version > section.source.version ? (
                <Button type="button" tone="secondary" size="small" disabled={pending} onClick={update}>Update to version {template.version}</Button>
              ) : null}
              {template ? <Button type="button" tone="secondary" size="small" disabled={pending} onClick={() => saveTemplate(true)}>Save as version {template.version + 1}</Button> : null}
              <Button type="button" tone="text" size="small" disabled={pending} onClick={() => onChange({ ...section, source: null, overrides: [] })}>Detach</Button>
            </div>
          </>
        ) : null}
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1"><Text id="vc-template-name" label="New template name" value={templateName} onChange={setTemplateName} /></div>
          <Button type="button" tone="secondary" size="small" disabled={pending || !templateName.trim()} onClick={() => saveTemplate(false)}>Save as template</Button>
        </div>
        <div><Button type="button" tone="secondary" size="small" onClick={() => downloadComposition(section.document)}>Export</Button></div>
        <ErrorText>{problem}</ErrorText>
      </Group>

      <div data-part="composition">
        <CompositionEditor document={section.document} onChange={edit} piece={studio.piece} onPiece={studio.onPiece} />
      </div>
    </div>
  );
}
