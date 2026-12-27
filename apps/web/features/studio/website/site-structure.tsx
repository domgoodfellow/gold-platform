'use client';

import { useState, type ReactNode } from 'react';
import { Plus } from 'lucide-react';
import type { PageTemplate, WebsiteContent, WebsiteSection } from '@/lib/domain/public-site/schema';
import { Button } from '@/components/controls/button';
import { FieldLabel, Hint, TextInput } from '@/components/controls/inputs';
import { cx, FOCUS_RING } from '@/components/class-names';
import { sectionLabel } from '@/lib/domain/public-site/section-registry';
import { pagePath } from '@/lib/domain/public-site/paths';
import { isSection, type Selection } from './types';
import { sectionParts } from './section-parts';
import { SelectField } from '@/components/controls/select-field';

/** An icon-less text button small enough to sit on a row; the label is the name a screen reader gets. */
function RowButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={cx('rounded px-1.5 py-0.5 text-xs text-muted transition hover:bg-secondary hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent', FOCUS_RING)}
    >
      {children}
    </button>
  );
}

function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="flex h-8 items-center justify-between gap-2 pl-2.5"><h3 className="min-w-0 truncate text-sm font-semibold">{title}</h3>{children}</div>;
}

function AddButton({ label, disabled, onClick }: { label: string; disabled?: boolean; onClick: () => void }) {
  return <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className={cx('grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-foreground disabled:opacity-40', FOCUS_RING)}><Plus aria-hidden className="size-4" /></button>;
}

/** Adding a page: blank, or a copy of a page template. Either way it is the business's own page from then on. */
function AddPage({ templates, disabled, onAdd }: { templates: PageTemplate[]; disabled: boolean; onAdd: (name: string, templateKey: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [templateKey, setTemplateKey] = useState('');

  if (!open) {
    return <Heading title="Pages"><AddButton label="Add page" disabled={disabled} onClick={() => setOpen(true)} /></Heading>;
  }
  const submit = () => {
    const chosen = templates.find((template) => template.key === templateKey);
    onAdd(name.trim() || chosen?.page.name || 'New page', templateKey || null);
    setOpen(false); setName(''); setTemplateKey('');
  };
  return (
    <>
    <Heading title="Pages" />
    <div className="mb-2 grid gap-3 rounded-md border border-border p-3">
      <FieldLabel className="grid gap-1 text-xs">
        Page name
        <TextInput size="small" value={name} onChange={(event) => setName(event.target.value)} />
      </FieldLabel>
      <FieldLabel className="grid gap-1 text-xs">
        Start from
        <SelectField size="small" value={templateKey} onValueChange={(next) => setTemplateKey(next)} options={[{ value: '', label: 'A blank page' }, ...templates.map((template) => ({ value: template.key, label: template.name }))]} />
      </FieldLabel>
      <div className="flex gap-2">
        <Button type="button" size="small" onClick={submit}>Add page</Button>
        <Button type="button" tone="secondary" size="small" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </div>
    </>
  );
}

/** What every page shares: the header, the footer, the look. */
function FrameRow({ label, selected, onSelect }: { label: string; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className={cx(
        'flex w-full items-center rounded px-2.5 py-2 text-left text-sm transition',
        FOCUS_RING,
        selected ? 'bg-selected font-medium' : 'text-muted hover:bg-secondary hover:text-foreground',
      )}
    >
      {label}
    </button>
  );
}

/** What a section is called here: a composition by its own name, any other by its kind. */
const nameOf = (section: WebsiteSection) => (section.kind === 'composition' ? section.document.name : sectionLabel(section.kind));

/**
 * The website's parts, as a visitor meets them. The pages, then the page being worked on: its
 * sections in order, a composition with its words and pieces under it, any other with its parts
 * once it is selected, each opening its field in Inspector; then what every page shares. Every
 * section row has buttons for what it can do (move, duplicate, remove), because dragging is never
 * the only way to reorder.
 */
export function SiteStructure({
  content, pageId, selected, disabled, pageTemplates, cracks = false, piece = null, onPiece,
  builtIn = [], onEditBuiltIn, onSelectPage, onSelect, onAddPage, onAddSection, onMoveSection, onDuplicateSection, onRemoveSection,
}: {
  content: WebsiteContent;
  pageId: string;
  selected: Selection;
  disabled?: boolean;
  pageTemplates: PageTemplate[];
  /** Whether the page has a stone whose cracks can be worked on. */
  cracks?: boolean;
  /** The composition piece selected on the canvas, here or in the timeline. */
  piece?: string | null;
  onPiece?: (sectionId: string, piece: string) => void;
  /** Pages the website serves as built, until one is edited here. */
  builtIn?: { slug: string; name: string }[];
  onEditBuiltIn?: (slug: string) => void;
  onSelectPage: (pageId: string) => void;
  onSelect: (selection: Selection) => void;
  onAddPage: (name: string, templateKey: string | null) => void;
  onAddSection: () => void;
  onMoveSection: (sectionId: string, direction: 'up' | 'down') => void;
  onDuplicateSection: (sectionId: string) => void;
  onRemoveSection: (sectionId: string) => void;
}) {
  const page = content.pages.find((entry) => entry.id === pageId) ?? content.pages[0]!;
  const inner = (current: boolean) => cx('flex w-full min-w-0 items-center gap-2 truncate rounded py-1.5 pl-5 pr-2 text-left text-sm', FOCUS_RING, current ? 'bg-selected font-medium' : 'text-muted hover:bg-secondary hover:text-foreground');
  return (
    <nav aria-label="Website structure" className="flex flex-col">
      <AddPage templates={pageTemplates} disabled={!!disabled} onAdd={onAddPage} />
      <ul className="flex flex-col gap-0.5">
        {content.pages.map((entry) => {
          const current = entry.id === pageId;
          return (
            <li key={entry.id}>
              <button
                type="button"
                onClick={() => { onSelectPage(entry.id); onSelect('page'); }}
                aria-current={current ? 'page' : undefined}
                className={cx(
                  'flex w-full items-baseline justify-between gap-2 rounded px-2.5 py-1.5 text-left text-sm transition',
                  FOCUS_RING,
                  current ? 'bg-selected font-medium' : 'text-muted hover:bg-secondary hover:text-foreground',
                )}
              >
                <span className="truncate">{entry.name}</span>
                <span className="shrink-0 font-mono text-xs opacity-60">{pagePath(entry)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {builtIn.length ? (
        <ul aria-label="Built-in pages" className="flex flex-col gap-0.5">
          {builtIn.map((entry) => (
            <li key={entry.slug} className="flex items-center justify-between gap-2 py-0.5 pl-2.5 pr-1 text-sm text-muted">
              <span className="min-w-0 truncate">{entry.name} <span className="font-mono text-xs opacity-70">/{entry.slug}</span></span>
              <Button type="button" tone="text" size="small" disabled={disabled} aria-label={`Edit the built-in ${entry.name} page`} onClick={() => onEditBuiltIn?.(entry.slug)}>Edit</Button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="-mx-3 mt-3 border-t border-border px-3 pt-2">
        <Heading title={page.name}><AddButton label="Add section" disabled={disabled} onClick={onAddSection} /></Heading>
        {page.sections.length === 0 ? <p className="px-2.5 py-1 text-xs text-subtle">No sections yet</p> : null}
        <ol aria-label={`Sections of ${page.name}`} className="flex flex-col gap-0.5">
          {page.sections.map((section, index) => {
            const isSelected = isSection(selected) && selected.sectionId === section.id;
            const part = isSelected ? selected.part : undefined;
            const name = nameOf(section);
            return (
              <li key={section.id} className="flex min-w-0 flex-col gap-0.5">
                <div className={cx('group flex min-w-0 items-center justify-between gap-1 rounded', isSelected && !part && !(section.kind === 'composition' && piece) ? 'bg-selected' : 'hover:bg-secondary')}>
                  <button
                    type="button"
                    onClick={() => onSelect({ sectionId: section.id })}
                    aria-current={isSelected && !part ? 'true' : undefined}
                    className={cx('min-w-0 flex-1 truncate rounded px-2.5 py-1.5 text-left text-sm', FOCUS_RING, isSelected && 'font-medium')}
                  >
                    {name}
                  </button>
                  <span className={cx('shrink-0', isSelected ? 'flex' : 'hidden group-focus-within:flex group-hover:flex')}>
                    <RowButton label={`Move ${name} up`} disabled={disabled || index === 0} onClick={() => onMoveSection(section.id, 'up')}>↑</RowButton>
                    <RowButton label={`Move ${name} down`} disabled={disabled || index === page.sections.length - 1} onClick={() => onMoveSection(section.id, 'down')}>↓</RowButton>
                    <RowButton label={`Duplicate ${name}`} disabled={disabled} onClick={() => onDuplicateSection(section.id)}>⧉</RowButton>
                    <RowButton label={`Remove ${name}`} disabled={disabled} onClick={() => onRemoveSection(section.id)}>✕</RowButton>
                  </span>
                </div>
                {section.kind === 'composition' ? (
                  <div role="group" aria-label={`Pieces of ${name}`} className="flex flex-col">
                    {section.document.fragments.filter((fragment) => fragment.content).map((fragment) => {
                      const current = isSelected && piece === fragment.id;
                      const words = fragment.content?.component === 'intro' ? fragment.content.heading : null;
                      return (
                        <button key={fragment.id} type="button" onClick={() => onPiece?.(section.id, fragment.id)} aria-current={current ? 'true' : undefined} className={inner(current)}>
                          {words === null ? <span aria-hidden className="size-2 shrink-0 rotate-45 border border-[#b0823a]" /> : null}
                          <span className="truncate">{words ?? fragment.label}</span>
                        </button>
                      );
                    })}
                  </div>
                ) : isSelected ? (
                  <div role="group" aria-label={`Parts of ${name}`} className="flex flex-col">
                    {sectionParts(section).map((entry) => (
                      <button
                        key={entry.key}
                        type="button"
                        onClick={() => onSelect({ sectionId: section.id, part: entry.key })}
                        aria-current={part === entry.key ? 'true' : undefined}
                        className={cx(inner(part === entry.key), 'block')}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>

      {cracks ? <div className="mt-2"><FrameRow label="Cracks" selected={selected === 'cracks'} onSelect={() => onSelect('cracks')} /></div> : null}

      <div className="-mx-3 mt-3 border-t border-border px-3 pt-2">
        <Heading title="Every page" />
        <FrameRow label="Header" selected={selected === 'header'} onSelect={() => onSelect('header')} />
        <FrameRow label="Footer" selected={selected === 'footer'} onSelect={() => onSelect('footer')} />
        {content.frame !== undefined ? <FrameRow label="Look and material" selected={selected === 'colours'} onSelect={() => onSelect('colours')} /> : null}
        {disabled ? <Hint className="mt-2 text-xs">Read-only while in review.</Hint> : null}
      </div>
    </nav>
  );
}
