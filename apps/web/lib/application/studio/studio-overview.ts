import type { Db } from '@/lib/db/types';
import { listBookableTypes } from '@/lib/domain/booking/booking';
import { getAppStyle, getBrand, logoUrl, type Brand } from '@/lib/domain/branding/brand';
import type { OrganizationDesignDefaults } from '@/lib/design-system';
import { siteUrl } from '@/lib/seo/site';
import { portalEditorState } from '@/lib/domain/portal/definitions';
import { DEFAULT_PORTAL_CONTENT, parsePortalContent, type PortalContent } from '@/lib/domain/portal/composition';
import { getManagedHostname } from '@/lib/domain/domains/domains';
import { organizationPortalInviteCount } from '@/lib/domain/portal/portal';
import { listForms, studioResponses, type FormListEntry } from '@/lib/domain/forms/forms';
import { availableFeatureKeys, organizationResolvedFeatureStates } from '@/lib/domain/catalogue/organization-plans';
import type { ClientWebsite } from '@/lib/domain/public-site/schema';
import { listClientWebsites, siteEditorState, sitePreview, type PublicWebsiteSnapshot, type SiteExperience } from '@/lib/domain/public-site/public-site';
import { publicProfile } from '@/lib/domain/tenancy/profile';

/**
 * What is currently public for this business, and what needs attention — the read Studio's Home
 * summarizes. One projection over state that already exists elsewhere (the one-calculation rule and the single availability model's reasoning extended
 * to a summary screen): nothing here is a second website, brand, booking or portal model, and
 * nothing is stored — every figure is recomputed from its own domain's source of truth.
 */

export type StudioWebsiteState = 'not_configured' | 'draft' | 'in_review' | 'published';

export type StudioWebsiteSummary = {
  state: StudioWebsiteState;
  revisionNumber: number | null;
  publishedAt: string | null;
  /** The revision the dashboard shows: the live one, or the newest when nothing is live. */
  preview: { id: string; number: number; status: string } | null;
  working: { id: string; number: number; status: string; stale: boolean } | null;
};

/** What the dashboard thumbnail draws: one revision's home page, through its experience's renderer. */
export type StudioWebsiteThumbnail = {
  experience: SiteExperience;
  site: Pick<PublicWebsiteSnapshot, 'pages' | 'navigation' | 'profile' | 'brand' | 'frame' | 'forms'>;
  logoSrc: string | null;
};

export type StudioAttentionItem = {
  key: string;
  label: string;
};

/**
 * Public booking's readiness, as the first missing step: the booking module is not usable, no work
 * type is offered online, no public booking address (slug) exists, or it is set up. Each is a
 * different fix in a different place, so they are never collapsed into one "needs setting up".
 */
export type StudioBookingState = 'off' | 'no-types' | 'no-address' | 'ready';
export type StudioBooking = { state: StudioBookingState; bookableTypeCount: number; publicPath: string | null };

export function studioBookingState(input: { moduleUsable: boolean; bookableTypeCount: number; slug: string | null }): StudioBooking {
  const state: StudioBookingState = !input.moduleUsable ? 'off' : input.bookableTypeCount === 0 ? 'no-types' : !input.slug ? 'no-address' : 'ready';
  return { state, bookableTypeCount: input.bookableTypeCount, publicPath: state === 'ready' ? `/book/${input.slug}` : null };
}

export type StudioFormsSummary = {
  /** Forms that are not archived. */
  total: number;
  published: number;
  /** Forms with a draft nobody has published yet. */
  withDraft: number;
  responses: number;
};

export type StudioOverview = {
  /** Null when this member's role cannot see website state (the same gate `studio/website` uses). */
  website: StudioWebsiteSummary | null;
  /** Websites being built for customers, newest work first; empty without permission to edit websites. */
  clientWebsites: ClientWebsite[];
  /** Null without a website revision to show, or without permission to see one. */
  thumbnail: StudioWebsiteThumbnail | null;
  /** Null when this member's role cannot manage forms. */
  forms: StudioFormsSummary | null;
  formPreview: FormListEntry[];
  recentResponses: Awaited<ReturnType<typeof studioResponses>>['recent'];
  recentPublishing: Array<{ id: string; number: number; status: string }>;
  suggestions: Array<{ key: string; label: string }>;
  brand: Brand;
  logoSrc: string | null;
  appStyle: OrganizationDesignDefaults;
  booking: StudioBooking;
  /** What a customer opens: the published pages, or the ones everybody starts with. */
  portal: { activeInviteCount: number; published: boolean; content: PortalContent };
  /** Where the live website is read: GildOps' own site on its own domain, any other at its managed address. Null until there is one. */
  publicUrl: string | null;
  hostname: string | null;
  attention: StudioAttentionItem[];
};

function summarizeWebsite(state: Awaited<ReturnType<typeof siteEditorState>>): StudioWebsiteSummary {
  const revision = state?.published ?? state?.working;
  const details = {
    preview: revision ? { id: revision.id, number: revision.number, status: revision.status } : null,
    working: state?.working ? { id: state.working.id, number: state.working.number, status: state.working.status, stale: state.working.stale } : null,
  };
  if (!state) return { state: 'not_configured', revisionNumber: null, publishedAt: null, ...details };
  if (state.published) {
    return { state: 'published', revisionNumber: state.published.number, publishedAt: state.published.publishedAt ?? null, ...details };
  }
  if (state.working) {
    return {
      state: state.working.status === 'in_review' ? 'in_review' : 'draft',
      revisionNumber: state.working.number,
      publishedAt: null,
      ...details,
    };
  }
  return { state: 'not_configured', revisionNumber: null, publishedAt: null, ...details };
}

export async function studioOverview(
  db: Db,
  input: { organizationId: string; slug: string | null; organizationName: string; mayManageWebsite: boolean; mayEditWebsite?: boolean },
): Promise<StudioOverview> {
  const mayEditWebsite = input.mayManageWebsite || (input.mayEditWebsite ?? false);
  const [clientWebsites, siteState, forms, brand, bookableTypes, portal, managedAddress, profile, featureStates, appStyle, portalState] = await Promise.all([
    mayEditWebsite ? listClientWebsites(db, input.organizationId) : [],
    mayEditWebsite ? siteEditorState(db, input.organizationId) : Promise.resolve(null),
    input.mayManageWebsite ? listForms(db, input.organizationId) : Promise.resolve(null),
    getBrand(db, { organizationId: input.organizationId }),
    listBookableTypes(db, { organizationId: input.organizationId }),
    organizationPortalInviteCount(db, { organizationId: input.organizationId }),
    getManagedHostname(db, { slug: input.slug }),
    publicProfile(db, { organizationId: input.organizationId, fallbackName: input.organizationName }),
    organizationResolvedFeatureStates(db, { organizationId: input.organizationId }),
    getAppStyle(db, { organizationId: input.organizationId }),
    input.mayManageWebsite ? portalEditorState(db, input.organizationId) : null,
  ]);
  const responses = forms ? await studioResponses(db, input.organizationId, forms) : null;

  const website = mayEditWebsite ? summarizeWebsite(siteState) : null;
  const shown = website?.preview ? await sitePreview(db, { organizationId: input.organizationId, revisionId: website.preview.id }) : null;
  const thumbnail: StudioWebsiteThumbnail | null = shown && siteState ? {
    experience: siteState.experience,
    site: { pages: shown.pages, navigation: shown.navigation, profile: shown.profile, brand: shown.brand, frame: shown.frame, forms: shown.forms },
    logoSrc: shown.brand.logoPath ? logoUrl(db, shown.brand.logoPath) : null,
  } : null;

  const publishedPortal = portalState?.definition?.published_revision_id ? portalState.history.find((revision) => revision.id === portalState.definition!.published_revision_id) : undefined;
  const publicUrl = !siteState?.published ? null : siteState.experience === 'gildops_marketing' ? siteUrl().origin : managedAddress.state === 'ready' ? `https://${managedAddress.hostname}` : null;

  const attention: StudioAttentionItem[] = [];
  if (website?.state === 'not_configured') attention.push({ key: 'website-not-published', label: 'No homepage has been published.' });
  if (siteState?.working?.stale) {
    const label = siteState.published ? `A newer website version was started before version ${siteState.published.number} went live.` : 'A website version was started before the current website went live.';
    attention.push({ key: 'website-stale-draft', label });
  }
  else if (siteState?.working?.status === 'draft') attention.push({ key: 'website-draft', label: 'The website has a version that is not live yet.' });
  if (siteState?.working?.status === 'in_review') attention.push({ key: 'website-in-review', label: 'A website version is waiting for review.' });
  for (const site of clientWebsites) {
    if (site.response === 'changes_requested' && site.answeredVersionNumber === site.versionNumber) attention.push({ key: `website-client:${site.siteId}`, label: `${site.name} asked for changes to version ${site.versionNumber}.` });
  }
  const liveForms = (forms ?? []).filter((form) => !form.archived);
  const formsSummary: StudioFormsSummary | null = forms
    ? {
        total: liveForms.length,
        published: liveForms.filter((form) => form.publishedRevisionNumber !== null).length,
        withDraft: liveForms.filter((form) => form.hasDraft).length,
        responses: responses?.total ?? 0,
      }
    : null;
  if (liveForms.some((form) => form.publishedRevisionNumber === null)) attention.push({ key: 'form-unpublished', label: 'A form has never been published.' });
  const booking = studioBookingState({ moduleUsable: availableFeatureKeys(featureStates).has('booking'), bookableTypeCount: bookableTypes.length, slug: input.slug });
  if (booking.state === 'no-types') attention.push({ key: 'booking-no-type', label: 'No work type is offered for online booking.' });
  if (booking.state === 'no-address') attention.push({ key: 'booking-no-address', label: 'Online booking has no public address.' });
  if (liveForms.some((form) => form.hasDraft && form.publishedRevisionNumber !== null)) attention.push({ key: 'form-draft', label: 'A published form has unpublished changes.' });
  // Optional polish, not an exception: a business may publish with no logo and no introduction.
  const suggestions: Array<{ key: string; label: string }> = [];
  if (!brand.logoPath) suggestions.push({ key: 'brand-logo', label: 'Add a logo to appear on your website and booking page.' });
  if (!profile.intro) suggestions.push({ key: 'profile-incomplete', label: 'Add a short introduction to your public profile.' });

  return {
    website,
    clientWebsites,
    thumbnail,
    suggestions,
    forms: formsSummary,
    formPreview: (forms ?? []).slice(0, 6),
    recentResponses: responses?.recent ?? [],
    recentPublishing: (siteState?.history ?? []).slice(0, 5).map((revision) => ({
      id: revision.id,
      number: revision.number,
      status: revision.status,
    })),
    brand,
    logoSrc: brand.logoPath ? logoUrl(db, brand.logoPath) : null,
    appStyle,
    booking,
    portal: { activeInviteCount: portal.active, published: Boolean(publishedPortal), content: publishedPortal ? parsePortalContent(publishedPortal.content) : DEFAULT_PORTAL_CONTENT },
    publicUrl,
    hostname: publicUrl ? new URL(publicUrl).host : managedAddress.state === 'ready' ? managedAddress.hostname : null,
    attention,
  };
}
