import { ButtonLink } from '@/components/controls/button';
import { StatePill } from '@/components/operational/primitives';
import { Section, SectionHeading } from '@/components/surfaces/section';
import type { ClientWebsite } from '@/lib/domain/public-site/schema';

/** The website being built for this contact in Studio, or where to start one. */
export function ContactWebsite({ organizationId, customerId, timezone, website }: { organizationId: string; customerId: string; timezone: string; website: ClientWebsite | null }) {
  const studio = `/organizations/${organizationId}/studio/website`;
  const answered = website?.response && website.answeredVersionNumber === website.versionNumber ? website.response : null;
  return (
    <Section>
      <SectionHeading>Website</SectionHeading>
      <div className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm">
        {website ? (
          <span className="flex flex-wrap items-center gap-2">
            Version {website.versionNumber}, saved {new Intl.DateTimeFormat('en-CA', { dateStyle: 'medium', timeZone: timezone }).format(new Date(website.savedAt))}
            {answered ? <StatePill tone={answered === 'approved' ? 'success' : 'warning'}>{answered === 'approved' ? 'Approved' : 'Asked for changes'}</StatePill> : null}
          </span>
        ) : <span className="text-muted">None in Studio yet.</span>}
        <ButtonLink tone="secondary" size="small" href={website ? `${studio}?site=${website.siteId}` : `${studio}?client=${customerId}`}>{website ? 'Open in Studio' : 'Start a website'}</ButtonLink>
      </div>
    </Section>
  );
}
