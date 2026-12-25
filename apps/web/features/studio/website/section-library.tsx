'use client';

import { useState, useTransition } from 'react';
import type { SectionKind, SectionPattern, WebsiteSection } from '@/lib/domain/public-site/schema';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, Hint, TextArea } from '@/components/controls/inputs';
import type { CompositionTemplate } from '@/lib/domain/public-site/public-site';
import { importVisualDocument, VISUAL_IMPORT_LIMIT } from '@/lib/domain/public-site/visual-document';
import { CONNECTED_FORMAT, importConnectedDocument } from '@/lib/domain/public-site/connected-sections';
import type { compositionTemplateDocumentAction } from './actions';
import { GroupHeading } from '@/components/surfaces/section';
import {
  PageDrawer, PageDrawerContent, PageDrawerDescription, PageDrawerHeader, PageDrawerTitle,
} from '@/components/panels/page-drawer';
import { newId, sectionFromPattern } from '@/lib/domain/public-site/composition';
import { SECTION_GROUPS, SECTION_REGISTRY, type SectionGroup } from '@/lib/domain/public-site/section-registry';
import type { FormOption } from './types';
import { SelectField } from '@/components/controls/select-field';

type Choice = { key: string; name: string; description?: string; make: () => WebsiteSection };

function ChoiceRow({ choice, onAdd }: { choice: Choice; onAdd: (section: WebsiteSection) => void }) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3">
      <div className="min-w-0">
        <p className="font-medium">{choice.name}</p>
        {choice.description ? <p className="text-sm text-muted">{choice.description}</p> : null}
      </div>
      <Button type="button" tone="secondary" size="small" aria-label={`Add ${choice.name}`} onClick={() => onAdd(choice.make())}>Add</Button>
    </li>
  );
}

function FormChoice({ forms, onAdd }: { forms: FormOption[]; onAdd: (section: WebsiteSection) => void }) {
  const definition = SECTION_REGISTRY.form;
  const [formId, setFormId] = useState('');
  if (forms.length === 0) {
    return <Hint className="py-3">Create a form in Studio to place it on a page.</Hint>;
  }
  const chosen = forms.find((form) => form.id === formId);
  return (
    <div className="grid gap-2 py-3">
      <p className="font-medium">{definition.label}</p>
      <p className="text-sm text-muted">{definition.description}</p>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-3">
        <FieldLabel className="grid gap-1 text-xs">
          Form
          <SelectField size="small" value={formId} onValueChange={(next) => setFormId(next)} options={[{ value: '', label: 'Choose a form…' }, ...forms.map((form) => ({ value: form.id, label: `${form.name}${form.published ? '' : ' (not published)'}` }))]} />
        </FieldLabel>
        <Button
          type="button" tone="secondary" size="small" disabled={!chosen} aria-label="Add form section"
          onClick={() => { if (chosen) onAdd(definition.create(newId(), { formId: chosen.id, name: chosen.name })); }}
        >
          Add
        </Button>
      </div>
    </div>
  );
}

/** The `format` a file names, if it is JSON that names one. */
function fileFormat(source: string): unknown {
  try {
    const value: unknown = JSON.parse(source);
    return typeof value === 'object' && value !== null ? (value as { format?: unknown }).format : null;
  } catch {
    return null;
  }
}

/** Compositions from the business's own templates, and from a file someone exported. */
function CompositionChoices({ organizationId, templates, templateDocument, onAdd }: { organizationId: string; templates: CompositionTemplate[]; templateDocument: typeof compositionTemplateDocumentAction; onAdd: (section: WebsiteSection) => void }) {
  const [pasted, setPasted] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const place = (source: string) => {
    // A connected sections file becomes connected sections; any other, a composition.
    if (fileFormat(source) === CONNECTED_FORMAT) {
      const connected = importConnectedDocument(source);
      if ('error' in connected) { setProblem(connected.error); return; }
      setProblem(null);
      setPasted('');
      onAdd({ id: newId(), kind: 'connected', document: connected.document });
      return;
    }
    const result = importVisualDocument(source);
    if ('error' in result) { setProblem(result.error); return; }
    setProblem(null);
    setPasted('');
    onAdd({ id: newId(), kind: 'composition', document: result.document, source: null, overrides: [] });
  };
  const fromTemplate = (template: CompositionTemplate) => startTransition(async () => {
    const result = await templateDocument({ organizationId, templateId: template.id, version: template.version });
    if ('error' in result) { setProblem(result.error); return; }
    setProblem(null);
    onAdd({ id: newId(), kind: 'composition', document: result.document, source: { templateId: template.id, version: template.version }, overrides: [] });
  });
  return (
    <div className="grid gap-3 py-3">
      {templates.length ? (
        <ul className="divide-y divide-border" aria-label="Your composition templates">
          {templates.map((template) => (
            <li key={template.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 py-3">
              <div className="min-w-0">
                <p className="font-medium">{template.name}</p>
                <p className="text-sm text-muted">Version {template.version}</p>
              </div>
              <Button type="button" tone="secondary" size="small" disabled={pending} aria-label={`Add ${template.name}`} onClick={() => fromTemplate(template)}>Add</Button>
            </li>
          ))}
        </ul>
      ) : null}
      <FieldLabel className="grid gap-1 text-sm">
        Import a composition file
        <input
          type="file" accept="application/json,.json" className="text-sm"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            if (file.size > VISUAL_IMPORT_LIMIT) { setProblem('This file is too large to be a composition.'); return; }
            void file.text().then(place);
          }}
        />
      </FieldLabel>
      <FieldLabel className="grid gap-1 text-sm">
        Or paste one
        <TextArea rows={3} className="font-mono text-xs" value={pasted} onChange={(event) => setPasted(event.target.value)} />
      </FieldLabel>
      <div><Button type="button" tone="secondary" size="small" disabled={!pasted.trim()} onClick={() => place(pasted)}>Import</Button></div>
      <ErrorText>{problem}</ErrorText>
    </div>
  );
}

/**
 * The section chooser. Every entry comes from the section registry — a blank section of each
 * registered kind — and from the platform's section patterns, which become real sections of a
 * registered kind with nothing left pointing back at the pattern. There is no second hand-kept list.
 */
export function SectionLibrary({ open, onOpenChange, forms, patterns, onAdd, compositions = null }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  forms: FormOption[];
  patterns: SectionPattern[];
  onAdd: (section: WebsiteSection) => void;
  /** Offered on GildOps' own website only; null elsewhere. */
  compositions?: { organizationId: string; templates: CompositionTemplate[]; templateDocument: typeof compositionTemplateDocumentAction } | null;
}) {
  const kinds = (Object.keys(SECTION_REGISTRY) as SectionKind[]).filter((kind) => compositions || !SECTION_REGISTRY[kind].limitedRelease);
  const choicesIn = (group: SectionGroup): Choice[] => [
    ...kinds
      .filter((kind) => SECTION_REGISTRY[kind].group === group && !SECTION_REGISTRY[kind].reference)
      .flatMap((kind): Choice[] => {
        const definition = SECTION_REGISTRY[kind];
        // A kind whose variants start from different content offers each one, by its own name only.
        if (definition.limitedRelease && definition.variants) {
          return definition.variants.map((variant) => ({ key: `kind:${kind}:${variant.value}`, name: variant.label, make: () => definition.create(newId(), undefined, variant.value) }));
        }
        return [{ key: `kind:${kind}`, name: definition.label, description: definition.description, make: () => definition.create(newId()) }];
      }),
    ...patterns
      .filter((pattern) => SECTION_REGISTRY[pattern.kind].group === group)
      .map((pattern) => ({ key: `pattern:${pattern.key}`, name: pattern.name, description: pattern.description, make: () => sectionFromPattern(pattern) })),
  ];

  return (
    <PageDrawer widthKey="studio.website.section-library" open={open} onOpenChange={onOpenChange}>
      <PageDrawerContent>
        <PageDrawerHeader>
          <PageDrawerTitle>Add section</PageDrawerTitle>
          <PageDrawerDescription>Sections are added to the end of the current page. Move them from the structure.</PageDrawerDescription>
        </PageDrawerHeader>
        <div className="grid gap-6">
          {SECTION_GROUPS.map((group) => {
            const choices = choicesIn(group);
            const hasForm = group === 'Forms';
            const hasCompositions = group === 'Compositions' && compositions !== null;
            if (choices.length === 0 && !hasForm && !hasCompositions) return null;
            return (
              <section key={group} aria-label={group}>
                <GroupHeading>{group}</GroupHeading>
                <ul className="divide-y divide-border">
                  {choices.map((choice) => <ChoiceRow key={choice.key} choice={choice} onAdd={onAdd} />)}
                </ul>
                {hasForm ? <FormChoice forms={forms} onAdd={onAdd} /> : null}
                {hasCompositions ? <CompositionChoices organizationId={compositions.organizationId} templates={compositions.templates} templateDocument={compositions.templateDocument} onAdd={onAdd} /> : null}
              </section>
            );
          })}
        </div>
      </PageDrawerContent>
    </PageDrawer>
  );
}
