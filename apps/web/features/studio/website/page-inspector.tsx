'use client';

import { useState } from 'react';
import { PAGE_SLUG_PATTERN, RESERVED_PAGE_SLUGS, type PageFlow, type SectionEntrance, type WebsiteContent, type WebsitePage } from '@/lib/domain/public-site/schema';
import { Button } from '@/components/controls/button';
import { ErrorText, FieldLabel, Hint, TextArea, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { navigationReferences, withPresentation, type PagePatch } from '@/lib/domain/public-site/composition';
import { HOME_STARTER_OVERVIEW } from '@/features/marketing-site/home-starter';
import { Text, Toggle } from './composition-controls';
import { ENTRANCE_OPTIONS, FLOW_OPTIONS } from '@/lib/domain/public-site/section-registry';

/** Why this path cannot be used, in the words the business would use; null when it can. */
function slugProblem(content: WebsiteContent, page: WebsitePage, slug: string): string | null {
  if (!PAGE_SLUG_PATTERN.test(slug)) return 'Use lowercase letters, numbers and hyphens, for example our-services.';
  if (slug.length > 60) return 'Keep the path under 60 characters.';
  if ((RESERVED_PAGE_SLUGS as readonly string[]).includes(slug)) return `/${slug} is used by the platform. Choose another path.`;
  if (content.pages.some((entry) => entry.id !== page.id && !entry.isHome && entry.slug === slug)) return `Another page already uses /${slug}.`;
  return null;
}

/**
 * What a page is: its name, where it is served, what search engines are told about it, and whether
 * it is the homepage. The path is not the page's identity — navigation follows the page, so
 * changing it never breaks a link inside the website. It does change the public address, and the old
 * address is not redirected.
 */
export function PageInspector({ content, page, onChange, onSetHome, onDuplicate, onDelete, onAddToNavigation, builtIn = null, onComplete, onStartHome }: {
  content: WebsiteContent;
  page: WebsitePage;
  onChange: (patch: PagePatch) => void;
  onSetHome: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onAddToNavigation: () => void;
  /** On GildOps' own website: this page replaces the built-in one at its path, or only opens it. */
  builtIn?: 'replaces' | 'opens' | null;
  onComplete?: () => void;
  /** On GildOps' homepage: replace its sections with the starting ones. */
  onStartHome?: () => void;
}) {
  const [confirmingStart, setConfirmingStart] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const references = navigationReferences(content, page.id);
  const problem = page.isHome ? null : slugProblem(content, page, page.slug);
  const overview = page.presentation?.overview;
  const problemId = `path-problem-${page.id}`;

  return (
    <div className="grid gap-4">
      <h3 className="font-semibold">Page</h3>
      <FieldLabel className="grid gap-1 text-sm">
        Name
        <TextInput value={page.name} maxLength={80} onChange={(event) => onChange({ name: event.target.value })} />
      </FieldLabel>

      {page.isHome ? (
        <Hint>This is the homepage. It is served at the root of the website.</Hint>
      ) : (
        <div className="grid gap-1">
          <FieldLabel className="grid gap-1 text-sm">
            Path
            <TextInput
              value={page.slug}
              maxLength={60}
              aria-invalid={problem ? true : undefined}
              aria-describedby={problem ? problemId : undefined}
              onChange={(event) => onChange({ slug: event.target.value.toLowerCase() })}
            />
          </FieldLabel>
          {problem ? <ErrorText id={problemId}>{problem}</ErrorText> : <Hint className="text-xs">Served at /{page.slug}. Changing it does not redirect the old address.</Hint>}
        </div>
      )}

      {onStartHome ? (
        confirmingStart ? (
          <div className="grid gap-2 rounded-md border border-border p-3" role="alert">
            <p className="text-sm">Replace this page’s {page.sections.length} sections with the starting homepage, in the mended look? The published website is unchanged until you publish.</p>
            <div className="flex gap-2">
              <Button type="button" tone="danger" size="small" onClick={() => { setConfirmingStart(false); onStartHome(); }}>Replace sections</Button>
              <Button type="button" tone="secondary" size="small" onClick={() => setConfirmingStart(false)}>Keep them</Button>
            </div>
          </div>
        ) : <div><Button type="button" tone="secondary" size="small" onClick={() => setConfirmingStart(true)}>Use the starting homepage</Button></div>
      ) : null}

      {builtIn === 'opens' ? (
        <div className="grid gap-2 rounded-md border border-border p-3 text-sm">
          <p>The rest of this page is built in.</p>
          <div><Button type="button" tone="secondary" size="small" onClick={onComplete}>Edit the rest</Button></div>
        </div>
      ) : null}

      <FieldLabel className="grid gap-1 text-sm">
        SEO title
        <TextInput value={page.seoTitle} maxLength={70} onChange={(event) => onChange({ seoTitle: event.target.value })} />
      </FieldLabel>
      <FieldLabel className="grid gap-1 text-sm">
        SEO description
        <TextArea rows={3} value={page.seoDescription} maxLength={180} onChange={(event) => onChange({ seoDescription: event.target.value })} />
      </FieldLabel>

      <div className="grid gap-4 border-t border-border pt-4">
        <FieldLabel className="grid gap-1 text-sm">
          Between sections
          <SelectField value={page.presentation?.flow ?? ''} onValueChange={(next) => onChange({ presentation: withPresentation(page.presentation, { flow: (next || undefined) as PageFlow | undefined }) })} options={FLOW_OPTIONS} />
        </FieldLabel>
        {page.presentation?.flow ? <Hint className="text-xs">Phones and narrow windows scroll as usual.</Hint> : null}
        <FieldLabel className="grid gap-1 text-sm">
          Sections arrive
          <SelectField value={page.presentation?.entrance ?? ''} onValueChange={(next) => onChange({ presentation: withPresentation(page.presentation, { entrance: (next || undefined) as SectionEntrance | undefined }) })} options={ENTRANCE_OPTIONS} />
        </FieldLabel>
      </div>

      {onStartHome ? (
        <div className="grid gap-3 border-t border-border pt-4">
          <Toggle
            id="page-overview" label="Show the whole page from further away before the end" checked={overview !== undefined}
            onChange={(on) => onChange({ presentation: withPresentation(page.presentation, { overview: on ? HOME_STARTER_OVERVIEW : undefined }) })}
          />
          {overview ? (
            <>
              <Text id="page-overview-heading" label="Heading beside it" value={overview.heading} onChange={(heading) => onChange({ presentation: withPresentation(page.presentation, { overview: { ...overview, heading } }) })} />
              <Text id="page-overview-body" label="Text beside it" multiline value={overview.body} onChange={(body) => onChange({ presentation: withPresentation(page.presentation, { overview: { ...overview, body } }) })} />
              <Hint className="text-xs">Drawn back in the mended look on wide screens. Elsewhere these words stand between two sections.</Hint>
            </>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-2 border-t border-border pt-4">
        {references.length === 0 ? (
          <div><Button type="button" tone="secondary" size="small" onClick={onAddToNavigation}>Add to navigation</Button></div>
        ) : (
          <Hint className="text-xs">In the navigation as {references.map((item) => `“${item.label}”`).join(', ')}.</Hint>
        )}
        {!page.isHome ? <div><Button type="button" tone="secondary" size="small" onClick={onSetHome}>Make this the homepage</Button></div> : null}
        <div><Button type="button" tone="secondary" size="small" onClick={onDuplicate}>Duplicate page</Button></div>
        {!page.isHome ? (
          confirmingDelete ? (
            <div className="grid gap-2 rounded-md border border-border p-3" role="alert">
              <p className="text-sm">
                {builtIn ? <>Remove your changes to “{page.name}” and use the built-in page?</> : <>Delete “{page.name}”?</>}{references.length > 0 ? ` Its ${references.length === 1 ? 'navigation link goes' : `${references.length} navigation links go`} with it.` : ''} The published website is unchanged until you publish.
              </p>
              <div className="flex gap-2">
                <Button type="button" tone="danger" size="small" onClick={() => { setConfirmingDelete(false); onDelete(); }}>{builtIn ? 'Use the built-in page' : 'Delete page'}</Button>
                <Button type="button" tone="secondary" size="small" onClick={() => setConfirmingDelete(false)}>Keep page</Button>
              </div>
            </div>
          ) : (
            <div><Button type="button" tone="danger" size="small" onClick={() => setConfirmingDelete(true)}>{builtIn ? 'Use the built-in page' : 'Delete page'}</Button></div>
          )
        ) : null}
      </div>
    </div>
  );
}
