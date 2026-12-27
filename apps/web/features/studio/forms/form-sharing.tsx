'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Button, ButtonLink } from '@/components/controls/button';
import { CopyField } from '@/components/controls/copy-field';
import { ErrorText, FieldLabel, Hint } from '@/components/controls/inputs';
import { GroupHeading } from '@/components/surfaces/section';
import { embedSnippet, placementLabels, stableFormPath, type FormPlacements } from '@/lib/domain/forms/forms';
import { setFormCreatesLeadsAction, setPortalFormAction } from '@/features/studio/forms/actions';
import { Switch } from '@/components/ui/switch';
import { Card } from '@/components/surfaces/card';

/**
 * Where a published form can be put, and where it already is: a section of the form's own page,
 * beneath the editor, because every part of it is about this form and the page behind a drawer added
 * nothing. Secondary to authoring on purpose: the toolbar only links down to it, so the builder is
 * not a row of tabs. Nothing here is infrastructure — the business is placing a form, not learning
 * how it is routed.
 *
 * The form is never copied into a place. The website names it, the portal lists it, and a link or an
 * embed opens it; each owner keeps its own reference, and this panel only asks them.
 */
export function FormSharing({ organizationId, formId, formSlug, publicKey, siteHostname, origin, published, placements, createsLeads }: {
  organizationId: string;
  formId: string;
  formSlug: string;
  publicKey: string;
  /** The business's own address for its website, when it has one that resolves. */
  siteHostname: string | null;
  origin: string;
  published: boolean;
  placements: FormPlacements;
  createsLeads: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const used = placementLabels(placements);

  const togglePortal = () => {
    setError(null);
    startTransition(async () => {
      const result = await setPortalFormAction({ organizationId, formId, enabled: !placements.portal });
      if (result.error) setError(result.error);
      else router.refresh();
    });
  };

  const setCreatesLeads = (next: boolean) => {
    setError(null);
    startTransition(async () => {
      const result = await setFormCreatesLeadsAction({ organizationId, formId, createsLeads: next });
      if (result.error) setError(result.error);
      else router.refresh();
    });
  };

  return (
    <Card as="section" id="sharing" aria-labelledby="form-sharing-heading" className="scroll-mt-20 p-4 gap-0">
      <h2 id="form-sharing-heading" className="text-sm font-semibold">Sharing</h2>
      {/* ui-copy-allow: actionable blocker, shown only while the form is unpublished */}
      {!published ? <Hint className="mt-1">Publish this form to share it. Links and embeds open the published version only.</Hint> : null}
        <div className="mt-4 grid gap-6 text-sm @min-[48rem]/editor:grid-cols-2">
          <section className="grid content-start gap-2" aria-label="Leads">
            <GroupHeading>Leads</GroupHeading>
            <div className="flex items-center gap-2"><Switch id="form-creates-leads" checked={createsLeads} disabled={pending} onCheckedChange={setCreatesLeads} /><FieldLabel htmlFor="form-creates-leads">Answers become leads in CRM</FieldLabel></div>
            <Hint>Answers through a campaign&rsquo;s link always do. Portal and booking answers never do.</Hint>
          </section>

          {published ? <section className="grid gap-2" aria-label="Link">
            <GroupHeading>Link</GroupHeading>
            <CopyField label="Form link" value={`${origin}${stableFormPath(publicKey)}`} />
            <Hint>This link keeps working if you rename the form or your business.</Hint>
            {siteHostname ? <CopyField label="Form link on your site" value={`https://${siteHostname}/forms/${formSlug}`} size="small" /> : null}
          </section> : null}

          <section className="grid gap-2" aria-label="Website">
            <GroupHeading>Website</GroupHeading>
            <p>{placements.websitePublished ? 'Shown on your published website.' : placements.websiteDraft ? 'Added to a website draft that is not published yet.' : 'Not on your website.'}</p>
            <div>
              <ButtonLink tone="secondary" size="small" href={`/organizations/${organizationId}/studio/website`}>
                {placements.websitePublished || placements.websiteDraft ? 'Open website' : 'Add to website'}
              </ButtonLink>
            </div>
          </section>

          <section className="grid gap-2" aria-label="Portal">
            <GroupHeading>Customer portal</GroupHeading>
            <p>{placements.portal ? 'Offered to customers in their portal.' : 'Not offered in the portal.'}</p>
            <div><Button tone="secondary" size="small" disabled={pending} onClick={togglePortal}>{placements.portal ? 'Remove from portal' : 'Add to portal'}</Button></div>
          </section>

          {published ? <section className="grid gap-2" aria-label="Embed">
            <GroupHeading>Embed on another site</GroupHeading>
            <CopyField label="Embed code" value={embedSnippet(origin, publicKey)} mono size="small" copiedMessage="Embed code copied" />
            <Hint>Paste it where the form should appear. It shows only the published form.</Hint>
          </section> : null}

          <section className="grid gap-1" aria-label="Used by">
            <GroupHeading>Used by</GroupHeading>
            <p>{used.length > 0 ? used.join(', ') : 'Nowhere yet.'}</p>
            {used.length > 0 ? <Hint>Remove a form from these places before archiving it.</Hint> : null}
          </section>

          <ErrorText role="alert" className="@min-[48rem]/editor:col-span-2">{error}</ErrorText>
        </div>
    </Card>
  );
}
