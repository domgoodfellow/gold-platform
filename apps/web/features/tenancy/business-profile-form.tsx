'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/controls/button';
import { TextInput, ErrorText, Hint } from '@/components/controls/inputs';
import { Card } from '@/components/surfaces/card';
import { Section, SectionHeading } from '@/components/surfaces/section';
import { useUnsavedChanges } from '@/components/controls/use-unsaved-changes';
import { NavigationSampleScope } from '@/components/navigation/navigation-sample';
import { OrgNav } from '@/features/shell/org-shell';
import { decorateBusinessNavigation } from '@/lib/application/shell/business-navigation';
import { BUSINESS_NOUNS, type BusinessProfile, type BusinessEntity } from '@/lib/domain/tenancy/business-profile';
import type { ShellSection } from '@/lib/navigation/shell';
import { saveBusinessProfileAction } from './business-profile-actions';

export type RenamablePage = { key: string; label: string; workspace: string };

/**
 * The business's words, saved together: what it calls its records and its pages. It renames only; the
 * order of pages is the product's (ADR-081). Studio → App & brand → Words draws it beside the sidebar
 * the words appear in; Setup embeds it under its own heading, without the sidebar.
 */
export function BusinessProfileForm({ organizationId, profile, pages, sections, embedded = false }: {
  organizationId: string;
  profile: BusinessProfile | null;
  /** The pages this person has that a business may rename, by their standard names. */
  pages: RenamablePage[];
  /** The person's sidebar before any words are applied, for the preview. */
  sections: ShellSection[];
  embedded?: boolean;
}) {
  const [draft, setDraftState] = useState<BusinessProfile>(profile ?? { revision: 0, nouns: {}, navigation: [], labels: {} });
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  useUnsavedChanges(dirty);
  const setDraft = (next: BusinessProfile) => { setDraftState(next); setDirty(true); };
  const groups = [...new Set(pages.map((page) => page.workspace))];

  /** An empty name is no name of its own: the page goes back to its standard one. */
  function rename(page: RenamablePage, value: string) {
    const labels = { ...draft.labels };
    if (value === '') delete labels[page.key];
    else labels[page.key] = value;
    setDraft({ ...draft, labels });
  }

  function save() {
    const labels = Object.fromEntries(Object.entries(draft.labels).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
    const next = { ...draft, labels, navigation: [] };
    start(async () => {
      const result = await saveBusinessProfileAction(organizationId, next);
      setError(result.error);
      if (result.error) return;
      setDraftState({ ...next, revision: draft.revision + 1 });
      setDirty(false);
      toast.success('Words saved');
      router.refresh();
    });
  }

  const form = (
    <form className="flex min-w-0 flex-col gap-6" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <Card as="section" aria-labelledby="terminology-nouns-heading">
        <div className="flex flex-col gap-4">
          <SectionHeading id="terminology-nouns-heading">Record names</SectionHeading>
          <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2">
            {Object.entries(BUSINESS_NOUNS).map(([key, defaults]) => {
              const entity = key as BusinessEntity;
              const words = draft.nouns[entity] ?? defaults;
              return (
                <fieldset key={key} className="flex min-w-0 flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">{defaults.singular}</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {(['singular', 'plural'] as const).map((form) => (
                      <label key={form} className="flex min-w-0 flex-col gap-1 text-xs text-muted">
                        {form === 'singular' ? 'One' : 'Several'}
                        <TextInput required maxLength={80} aria-label={`${defaults.singular} ${form}`} value={words[form]} onChange={(event) => setDraft({ ...draft, nouns: { ...draft.nouns, [entity]: { ...words, [form]: event.target.value } } })} />
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </div>
        </div>
      </Card>
      <Card as="section" aria-labelledby="terminology-pages-heading">
        <div className="flex flex-col gap-5">
          <SectionHeading id="terminology-pages-heading">Page names</SectionHeading>
          {groups.map((group) => (
            <fieldset key={group} className="min-w-0">
              <legend className="mb-2 text-sm font-medium">{group}</legend>
              <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {pages.filter((page) => page.workspace === group).map((page) => (
                  <label key={page.key} className="flex min-w-0 flex-col gap-1 text-xs text-muted">
                    {page.label}
                    <TextInput maxLength={80} aria-label={`${page.label} page name`} placeholder={page.label} value={draft.labels[page.key] ?? ''} onChange={(event) => rename(page, event.target.value)} />
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
          <Hint>Leave a name empty to use the standard one.</Hint>
        </div>
      </Card>
      <div className="flex flex-col items-start gap-3">
        <Button type="submit" disabled={!dirty} loading={pending}>Save words</Button>
        <ErrorText role="alert">{error}</ErrorText>
      </div>
    </form>
  );
  if (embedded) return <Section className="mt-6"><SectionHeading>Business words</SectionHeading><div className="mt-4">{form}</div></Section>;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
      {form}
      <Card className="min-w-0 lg:sticky lg:top-4">
        <h2 className="mb-2 text-sm font-medium">Your sidebar</h2>
        {/* A picture of the real sidebar with every page on it, so a name shows wherever it lands. */}
        <div tabIndex={0} role="group" aria-label="Your sidebar" data-words-preview className="h-[min(36rem,70dvh)] overflow-y-auto rounded-lg border border-border bg-sidebar text-sidebar-foreground" data-scrollbar="slim">
          <div inert className="group pb-4" data-state="expanded" data-collapsible="">
          <NavigationSampleScope>
            <OrgNav sections={decorateBusinessNavigation(sections, draft)} organizationId={organizationId} layout="continuous" pathname={`/organizations/${organizationId}`} label="Sidebar preview" />
          </NavigationSampleScope>
          </div>
        </div>
      </Card>
    </div>
  );
}
