'use client';

import type { ReactNode } from 'react';
import { LIVE_PARTS, type DetailLayout, type LivePart } from '@/lib/domain/public-site/schema';
import { OFFERINGS } from '@/lib/marketing/content';
import type { PublicLink, SectionEntrance, SectionKind, SectionOf, WebsiteSection } from '@/lib/domain/public-site/schema';
import { Button, ButtonLink } from '@/components/controls/button';
import { FieldLabel, Hint, TextArea, TextInput } from '@/components/controls/inputs';
import { FORM_GAP } from '@/lib/marketing/pages';
import { Text } from './composition-controls';
import { takesEntrance, withEntrance } from '@/lib/domain/public-site/composition';
import { DETAIL_LAYOUT_OPTIONS, ENTRANCE_OPTIONS, LIVE_PART_LABELS, SECTION_REGISTRY, sectionLabel } from '@/lib/domain/public-site/section-registry';
import type { FormOption } from './types';
import { SelectField } from '@/components/controls/select-field';
import { CompositionSectionEditor, type CompositionStudio } from './composition-section-editor';
import { ConnectedSectionsEditor } from './connected-sections-editor';

/**
 * How each kind of section is edited. `SECTION_EDITORS` is keyed by every registered kind, so a
 * kind with no editor is a type error. An editor can express only what the section's schema (and
 * the database behind it) would accept — no field here can say anything they would refuse.
 */

type EditorProps<K extends SectionKind> = {
  section: SectionOf<K>;
  onChange: (section: SectionOf<K>) => void;
  organizationId: string;
  forms: FormOption[];
  /** The product the page is about, as it reads mid-sentence, on GildOps' own product pages. */
  productPage?: string;
  /** Templates and the canvas scrubber, for a composition section. */
  composition?: CompositionStudio;
};

/** `part` marks the field Structure can bring into view (`section-parts.ts`). */
function Field({ label, value, onChange, multiline = false, part }: { label: string; value: string; onChange: (value: string) => void; multiline?: boolean; part?: string }) {
  const Control = multiline ? TextArea : TextInput;
  return (
    <FieldLabel className="grid gap-1 text-sm" data-part={part}>
      {label}
      <Control value={value} rows={multiline ? 3 : undefined} onChange={(event) => onChange(event.target.value)} />
    </FieldLabel>
  );
}

function LinkFields({ label, link, onChange, optional, part }: { label: string; link: PublicLink | undefined; onChange: (link: PublicLink | undefined) => void; optional?: boolean; part?: string }) {
  const value = link ?? { label: '', href: '' };
  return (
    <fieldset className="grid gap-2 rounded-md border border-border p-3" data-part={part}>
      <legend className="px-1 text-sm font-medium">{label}</legend>
      <Field label="Label" value={value.label} onChange={(next) => onChange({ ...value, label: next })} />
      <Field label="Path or anchor" value={value.href} onChange={(next) => onChange({ ...value, href: next })} />
      <Hint className="text-xs">A path inside this website, like /contact, or an anchor like #more.</Hint>
      {optional && link ? <div><Button type="button" tone="text" size="small" onClick={() => onChange(undefined)}>Remove this action</Button></div> : null}
    </fieldset>
  );
}

/** A repeated list of items the section's schema bounds; add and remove are bounded the same way. */
function ItemList<T>({ label, items, min, max, blank, onChange, children }: {
  label: string; items: T[]; min: number; max: number; blank: () => T; onChange: (items: T[]) => void;
  children: (item: T, change: (item: T) => void, index: number) => ReactNode;
}) {
  return (
    <div className="grid gap-3">
      {items.map((item, index) => (
        <div key={index} className="grid gap-2 border-l-2 border-border pl-3" data-part={`item-${index}`}>
          {children(item, (next) => onChange(items.map((entry, i) => (i === index ? next : entry))), index)}
          <div>
            <Button type="button" tone="text" size="small" disabled={items.length <= min} aria-label={`Remove ${label} ${index + 1}`} onClick={() => onChange(items.filter((_, i) => i !== index))}>Remove {label.toLowerCase()}</Button>
          </div>
        </div>
      ))}
      <div>
        <Button type="button" tone="secondary" size="small" disabled={items.length >= max} onClick={() => onChange([...items, blank()])}>Add {label.toLowerCase()}</Button>
      </div>
    </div>
  );
}

function Title({ kind }: { kind: SectionKind }) {
  return <h3 className="font-semibold">{sectionLabel(kind)}</h3>;
}

/** The links a hero or closing action leads with; on a product's page, the product's own actions can lead instead. */
type SectionActions = Pick<SectionOf<'hero'>, 'primaryCta' | 'secondaryCta' | 'pageActions'>;
function Actions<S extends SectionActions>({ section, productPage, onChange }: { section: S; productPage?: string; onChange: (section: S) => void }) {
  const change = (patch: SectionActions) => {
    const next = { ...section, ...patch };
    for (const key of ['primaryCta', 'secondaryCta', 'pageActions'] as const) if (next[key] === undefined) delete next[key];
    onChange(next);
  };
  return (
    <>
      {productPage || section.pageActions ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={section.pageActions === true} onChange={(event) => change({ pageActions: event.target.checked ? true : undefined })} />
          Lead with the actions for {productPage ?? 'this page’s product'}
        </label>
      ) : null}
      {section.pageActions && productPage ? null : section.primaryCta
        ? <LinkFields label="Primary action" part="primaryCta" link={section.primaryCta} optional onChange={(link) => change({ primaryCta: link })} />
        : <div><Button type="button" tone="secondary" size="small" onClick={() => change({ primaryCta: { label: 'Get in touch', href: '/contact' } })}>Add a primary action</Button></div>}
      {section.secondaryCta
        ? <LinkFields label="Secondary action" part="secondaryCta" link={section.secondaryCta} optional onChange={(link) => change({ secondaryCta: link })} />
        : <div><Button type="button" tone="secondary" size="small" onClick={() => change({ secondaryCta: { label: 'Learn more', href: '#more' } })}>Add a secondary action</Button></div>}
    </>
  );
}

function Hero({ section, onChange, productPage }: EditorProps<'hero'>) {
  const variants = SECTION_REGISTRY.hero.variants ?? [];
  return (
    <div className="grid gap-4">
      <Title kind="hero" />
      <FieldLabel className="grid gap-1 text-sm">
        Layout
        <SelectField value={section.variant} onValueChange={(next) => onChange({ ...section, variant: next as typeof section.variant })} options={[...variants.map((variant) => ({ value: variant.value, label: variant.label }))]} />
      </FieldLabel>
      <Field label="Eyebrow" value={section.eyebrow} onChange={(value) => onChange({ ...section, eyebrow: value })} />
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <Field label="Body" multiline value={section.body} onChange={(value) => onChange({ ...section, body: value })} />
      <Actions section={section} productPage={productPage} onChange={onChange} />
    </div>
  );
}

function Problem({ section, onChange }: EditorProps<'problem'>) {
  return (
    <div className="grid gap-4">
      <Title kind="problem" />
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <ItemList label="Paragraph" items={section.paragraphs} min={1} max={4} blank={() => ''} onChange={(paragraphs) => onChange({ ...section, paragraphs })}>
        {(paragraph, change, index) => <Field label={`Paragraph ${index + 1}`} multiline value={paragraph} onChange={change} />}
      </ItemList>
    </div>
  );
}

function Content({ section, onChange }: EditorProps<'content'>) {
  return (
    <div className="grid gap-4">
      <Title kind="content" />
      <Field label="Eyebrow" value={section.eyebrow} onChange={(value) => onChange({ ...section, eyebrow: value })} />
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <ItemList label="Paragraph" items={section.paragraphs} min={1} max={6} blank={() => ''} onChange={(paragraphs) => onChange({ ...section, paragraphs })}>
        {(paragraph, change, index) => <Field label={`Paragraph ${index + 1}`} multiline value={paragraph} onChange={change} />}
      </ItemList>
    </div>
  );
}

function Capabilities({ section, onChange }: EditorProps<'capabilities'>) {
  const variants = SECTION_REGISTRY.capabilities.variants ?? [];
  return (
    <div className="grid gap-4">
      <Title kind="capabilities" />
      <FieldLabel className="grid gap-1 text-sm">
        Layout
        <SelectField value={section.variant ?? 'cards'} onValueChange={(next) => onChange({ ...section, variant: next as NonNullable<typeof section.variant> })} options={variants.map((variant) => ({ value: variant.value, label: variant.label }))} />
      </FieldLabel>
      <Field label="Eyebrow" value={section.eyebrow} onChange={(value) => onChange({ ...section, eyebrow: value })} />
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <Field label="Body" multiline value={section.body} onChange={(value) => onChange({ ...section, body: value })} />
      <ItemList<SectionOf<'capabilities'>['items'][number]> label="Card" items={section.items} min={1} max={9} blank={() => ({ title: 'New card', body: 'A sentence about it.' })} onChange={(items) => onChange({ ...section, items })}>
        {(item, change, index) => (
          <>
            <Field label={`Card ${index + 1} title`} value={item.title} onChange={(value) => change({ ...item, title: value })} />
            <Field label={`Card ${index + 1} body`} multiline value={item.body} onChange={(value) => change({ ...item, body: value })} />
            <Field
              label={`Card ${index + 1} link (optional)`}
              value={item.href ?? ''}
              onChange={(value) => change(value.trim() ? { ...item, href: value } : { title: item.title, body: item.body })}
            />
          </>
        )}
      </ItemList>
      <Hint className="text-xs">A card link is a path inside this website, like /services or /services#repairs.</Hint>
    </div>
  );
}

function Process({ section, onChange }: EditorProps<'process'>) {
  return (
    <div className="grid gap-4">
      <Title kind="process" />
      <Field label="Eyebrow" value={section.eyebrow} onChange={(value) => onChange({ ...section, eyebrow: value })} />
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <ItemList label="Step" items={section.items} min={1} max={6} blank={() => ({ step: String(section.items.length + 1).padStart(2, '0'), title: 'New step', body: 'What happens.' })} onChange={(items) => onChange({ ...section, items })}>
        {(item, change, index) => (
          <>
            <Field label={`Step ${index + 1} number`} value={item.step} onChange={(value) => change({ ...item, step: value })} />
            <Field label={`Step ${index + 1} title`} value={item.title} onChange={(value) => change({ ...item, title: value })} />
            <Field label={`Step ${index + 1} body`} multiline value={item.body} onChange={(value) => change({ ...item, body: value })} />
          </>
        )}
      </ItemList>
    </div>
  );
}

function Trust({ section, onChange }: EditorProps<'trust'>) {
  return (
    <div className="grid gap-4">
      <Title kind="trust" />
      <Field label="Eyebrow" value={section.eyebrow} onChange={(value) => onChange({ ...section, eyebrow: value })} />
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <ItemList label="Reason" items={section.items} min={1} max={6} blank={() => ({ title: 'New reason', body: 'Say it plainly.' })} onChange={(items) => onChange({ ...section, items })}>
        {(item, change, index) => (
          <>
            <Field label={`Reason ${index + 1} title`} value={item.title} onChange={(value) => change({ ...item, title: value })} />
            <Field label={`Reason ${index + 1} body`} multiline value={item.body} onChange={(value) => change({ ...item, body: value })} />
          </>
        )}
      </ItemList>
    </div>
  );
}

function Cta({ section, onChange, productPage }: EditorProps<'cta'>) {
  return (
    <div className="grid gap-4">
      <Title kind="cta" />
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <Field label="Body" multiline value={section.body} onChange={(value) => onChange({ ...section, body: value })} />
      <Actions section={section} productPage={productPage} onChange={onChange} />
    </div>
  );
}

function Faq({ section, onChange }: EditorProps<'faq'>) {
  return (
    <div className="grid gap-4">
      <Title kind="faq" />
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <ItemList label="Question" items={section.items} min={1} max={20} blank={() => ({ question: 'A question', answer: 'The answer.' })} onChange={(items) => onChange({ ...section, items })}>
        {(item, change, index) => (
          <>
            <Field label={`Question ${index + 1}`} value={item.question} onChange={(value) => change({ ...item, question: value })} />
            <Field label={`Answer ${index + 1}`} multiline value={item.answer} onChange={(value) => change({ ...item, answer: value })} />
          </>
        )}
      </ItemList>
    </div>
  );
}

type DetailItem = SectionOf<'details'>['items'][number];

function DetailItemFields({ item, index, onChange }: { item: DetailItem; index: number; onChange: (item: DetailItem) => void }) {
  const points = item.points ?? [];
  const withPoints = (next: typeof points) => onChange(next.length ? { ...item, points: next } : { title: item.title, body: item.body });
  return (
    <>
      <Field label={`Item ${index + 1} title`} value={item.title} onChange={(value) => onChange({ ...item, title: value })} />
      <Field label={`Item ${index + 1} words`} multiline value={item.body} onChange={(value) => onChange({ ...item, body: value })} />
      <ItemList label={`Point in item ${index + 1}`} items={points} min={0} max={12} blank={() => ({ title: '', body: 'A short fact.' })} onChange={withPoints}>
        {(point, change, at) => (
          <>
            <Field label={`Point ${at + 1} title (optional)`} value={point.title} onChange={(value) => change({ ...point, title: value })} />
            <Field label={`Point ${at + 1} words`} multiline value={point.body} onChange={(value) => change({ ...point, body: value })} />
          </>
        )}
      </ItemList>
    </>
  );
}

function Details({ section, onChange }: EditorProps<'details'>) {
  return (
    <div className="grid gap-4">
      <Title kind="details" />
      <FieldLabel className="grid gap-1 text-sm">
        Layout
        <SelectField value={section.layout} onValueChange={(next) => onChange({ ...section, layout: next as DetailLayout })} options={[...DETAIL_LAYOUT_OPTIONS]} />
      </FieldLabel>
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <Field label="Body" multiline value={section.body} onChange={(value) => onChange({ ...section, body: value })} />
      <ItemList<DetailItem> label="Item" items={section.items} min={0} max={12} blank={() => ({ title: 'New item', body: 'A sentence about it.' })} onChange={(items) => onChange({ ...section, items })}>
        {(item, change, index) => <DetailItemFields item={item} index={index} onChange={change} />}
      </ItemList>
      <Field label="Closing line" multiline value={section.note} onChange={(value) => onChange({ ...section, note: value })} />
      {section.link
        ? <LinkFields label="Link" link={section.link} optional onChange={(link) => { const next = { ...section, link }; if (!link) delete next.link; onChange(next); }} />
        : <div><Button type="button" tone="secondary" size="small" onClick={() => onChange({ ...section, link: { label: 'Read more', href: '#more' } })}>Add a link</Button></div>}
    </div>
  );
}

function Offerings({ section, onChange }: EditorProps<'offerings'>) {
  const used = new Set(section.items.map((item) => item.product));
  const free = OFFERINGS.filter((offering) => !used.has(offering.id));
  return (
    <div className="grid gap-4">
      <Title kind="offerings" />
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <Field label="Body" multiline value={section.body} onChange={(value) => onChange({ ...section, body: value })} />
      <ItemList
        label="Product" items={section.items} min={1} max={Math.min(12, OFFERINGS.length)}
        blank={() => { const { id: product, summary, needs, worksWith } = free[0] ?? OFFERINGS[0]!; return { product, summary, needs, worksWith }; }}
        onChange={(items) => onChange({ ...section, items })}
      >
        {(item, change, index) => (
          <>
            <FieldLabel className="grid gap-1 text-sm">
              Product {index + 1}
              <SelectField value={item.product} onValueChange={(next) => change({ ...item, product: next })} options={OFFERINGS.filter((offering) => offering.id === item.product || !used.has(offering.id)).map((offering) => ({ value: offering.id, label: offering.name }))} />
            </FieldLabel>
            <Field label={`Product ${index + 1} description`} multiline value={item.summary} onChange={(value) => change({ ...item, summary: value })} />
            <Field label={`Product ${index + 1} what you need`} multiline value={item.needs} onChange={(value) => change({ ...item, needs: value })} />
            <Field label={`Product ${index + 1} works with`} multiline value={item.worksWith} onChange={(value) => change({ ...item, worksWith: value })} />
          </>
        )}
      </ItemList>
    </div>
  );
}

function Live({ section, onChange }: EditorProps<'live'>) {
  return (
    <div className="grid gap-4">
      <Title kind="live" />
      <FieldLabel className="grid gap-1 text-sm" data-part="part">
        Part
        <SelectField value={section.part} onValueChange={(next) => onChange({ ...section, part: next as LivePart })} options={LIVE_PARTS.map((part) => ({ value: part, label: LIVE_PART_LABELS[part] }))} />
      </FieldLabel>
      {section.part === 'consultation_form' ? (
        <>
          <Text id="live-gap-title" label="Its place says, before it arrives" value={section.gap?.title ?? FORM_GAP.title} onChange={(title) => onChange({ ...section, gap: { ...(section.gap ?? FORM_GAP), title } })} />
          <Text id="live-gap-body" label="And under that" value={section.gap?.body ?? FORM_GAP.body} onChange={(body) => onChange({ ...section, gap: { ...(section.gap ?? FORM_GAP), body } })} />
          <Hint className="text-xs">Shown in the mended look, where the form closes the homepage.</Hint>
        </>
      ) : null}
    </div>
  );
}

function FormEditor({ section, onChange, organizationId, forms }: EditorProps<'form'>) {
  const chosen = forms.find((form) => form.id === section.formId);
  return (
    <div className="grid gap-4">
      <Title kind="form" />
      <FieldLabel className="grid gap-1 text-sm" data-part="form">
        Form
        <SelectField value={section.formId} onValueChange={(next) => onChange({ ...section, formId: next })} options={[...(chosen ? [] : [{ value: section.formId, label: 'A form that is no longer available' }]), ...forms.map((form) => ({ value: form.id, label: `${form.name}${form.published ? '' : ' (not published)'}` }))]} />
      </FieldLabel>
      {chosen && !chosen.published ? <Hint>This form is not published, so visitors will see nothing here until it is.</Hint> : null}
      <Field label="Heading" part="heading" value={section.heading} onChange={(value) => onChange({ ...section, heading: value })} />
      <Field label="Introduction" multiline value={section.body} onChange={(value) => onChange({ ...section, body: value })} />
      <div>
        <ButtonLink tone="secondary" size="small" href={`/organizations/${organizationId}/studio/forms/${section.formId}`}>Edit form</ButtonLink>
        <Hint className="mt-2">The questions are edited in the form itself, not here.</Hint>
      </div>
    </div>
  );
}

const unavailable = async () => ({ error: 'Templates are not available here.' });
const STILL: CompositionStudio = { templates: [], onTemplatesChange: () => {}, scrub: null, onScrub: () => {}, saveTemplate: unavailable, templateDocument: unavailable };

function Composition({ section, onChange, organizationId, composition }: EditorProps<'composition'>) {
  return <CompositionSectionEditor section={section} onChange={onChange} organizationId={organizationId} studio={composition ?? STILL} />;
}

function Connected({ section, onChange }: EditorProps<'connected'>) {
  return <ConnectedSectionsEditor document={section.document} onChange={(document) => onChange({ ...section, document })} />;
}

export const SECTION_EDITORS: { [K in SectionKind]: (props: EditorProps<K>) => ReactNode } = {
  hero: Hero, problem: Problem, content: Content, capabilities: Capabilities, process: Process, trust: Trust, cta: Cta, form: FormEditor, faq: Faq, details: Details, offerings: Offerings, live: Live, composition: Composition, connected: Connected,
};

export function SectionEditor({ section, onChange, organizationId, forms, composition, productPage }: {
  section: WebsiteSection; onChange: (section: WebsiteSection) => void; organizationId: string; forms: FormOption[]; composition?: CompositionStudio; productPage?: string;
}) {
  const Edit = SECTION_EDITORS[section.kind] as (props: EditorProps<SectionKind>) => ReactNode;
  return (
    <>
      {Edit({ section: section as never, onChange: onChange as never, organizationId, forms, composition, productPage })}
      {takesEntrance(section) ? (
        <div className="mt-4 grid gap-4 border-t border-border pt-4">
          <FieldLabel className="grid gap-1 text-sm">
            Link name (optional)
            <TextInput
              value={section.anchor ?? ''} maxLength={40} placeholder="compare"
              onChange={(event) => {
                const anchor = event.target.value.replace(/[^A-Za-z0-9-]/g, '').replace(/^[^A-Za-z]+/, '');
                const next = { ...section, anchor: anchor || undefined };
                if (!anchor) delete next.anchor;
                onChange(next);
              }}
            />
          </FieldLabel>
        <FieldLabel className="grid gap-1 text-sm">
          Arrives
          <SelectField
            value={section.motion?.entrance ?? ''}
            onValueChange={(next) => onChange(withEntrance(section, (next || null) as SectionEntrance | 'none' | null))}
            options={[{ value: '', label: 'Same as the page' }, ...ENTRANCE_OPTIONS.map((option) => ({ value: option.value || 'none', label: option.label }))]}
          />
        </FieldLabel>
        </div>
      ) : null}
    </>
  );
}
