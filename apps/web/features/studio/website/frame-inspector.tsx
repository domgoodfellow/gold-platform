'use client';

import type { ReactNode } from 'react';
import type { PublicWebsiteSnapshot } from '@/lib/domain/public-site/schema';
import type { SiteExperience } from '@/lib/domain/public-site/public-site';
import { ButtonLink } from '@/components/controls/button';
import { Hint } from '@/components/controls/inputs';
import { formatPhoneForDisplay } from '@/lib/display/phone';

type Profile = PublicWebsiteSnapshot['profile'];

/** Organization Settings write these at once, outside any revision; the inspector says so where it links there. */
const LIVE_AT_ONCE = 'Saved there, it shows on the live website straight away.';

function Facts({ rows }: { rows: { label: string; value: string | null }[] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted">{row.label}</dt>
          <dd className={row.value ? 'break-words' : 'text-subtle'}>{row.value ?? 'Not set'}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * The header every page shares: the logo and name come from Branding and the public profile;
 * the links are the draft's navigation on a business's website, and code-owned on GildOps' own.
 */
export function HeaderInspector({ organizationId, experience, profile, navigation }: {
  organizationId: string;
  experience: SiteExperience;
  profile: Profile;
  /** The navigation editor, for a website whose header draws the draft's navigation. */
  navigation: ReactNode;
}) {
  return (
    <div className="grid gap-5">
      <h3 className="font-semibold">Header</h3>
      <div className="grid gap-3">
        <Facts rows={[{ label: 'Name', value: profile.displayName }]} />
        <div className="flex flex-wrap gap-2">
          <ButtonLink tone="secondary" size="small" href={`/organizations/${organizationId}/settings/branding`}>Edit logo and colours</ButtonLink>
        </div>
      </div>
      <div className="grid gap-3 border-t border-border pt-4">
        <h4 className="text-sm font-semibold">Navigation</h4>
        {experience === 'gildops_marketing'
          ? <Hint>The links in GildOps&apos; header are set in the site&apos;s code.</Hint>
          : navigation}
      </div>
    </div>
  );
}

/**
 * The footer every page shares. Its contact details are the business's public profile, not part of
 * the draft, so they are shown here and changed in Settings → Public profile.
 */
export function FooterInspector({ organizationId, experience, profile }: {
  organizationId: string;
  experience: SiteExperience;
  profile: Profile;
}) {
  const phone = profile.contactPhone ? formatPhoneForDisplay(profile.contactPhone) : null;
  const rows = experience === 'gildops_marketing'
    ? [{ label: 'Tagline', value: profile.tagline }, { label: 'Phone', value: phone }, { label: 'Email', value: profile.contactEmail }]
    : [{ label: 'Phone', value: phone }, { label: 'Email', value: profile.contactEmail }, { label: 'Address', value: profile.address }];
  return (
    <div className="grid gap-5">
      <h3 className="font-semibold">Footer</h3>
      <Facts rows={rows} />
      <div className="grid gap-2">
        <div>
          <ButtonLink tone="secondary" size="small" href={`/organizations/${organizationId}/settings/public-profile`}>Edit public profile</ButtonLink>
        </div>
        <Hint className="text-xs">{LIVE_AT_ONCE}</Hint>
      </div>
      {experience === 'gildops_marketing' ? <Hint className="text-xs">The footer&apos;s link columns are set in the site&apos;s code.</Hint> : null}
    </div>
  );
}
