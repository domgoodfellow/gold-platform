import { z } from 'zod';
import { FormPublicationSchema } from '@/lib/domain/forms/schema';
import { InternalHrefSchema, PublicLinkSchema } from '@/lib/domain/public-site/links';
import { CompositionSectionFields, opensPage } from '@/lib/domain/public-site/visual-document';
import { ConnectedDocumentSchema } from '@/lib/domain/public-site/connected-sections';

/**
 * The website vocabulary: a Site is pages, a Page is an ordered list of typed sections, and
 * navigation names a page by its stable id. This is a better error message at the trust boundary,
 * never a second authorization — `app.public_site_content_problem` in PostgreSQL is authoritative
 * for every writer and `public-site-schema.test.ts` keeps the two agreeing.
 *
 * The vocabulary is closed on purpose. There is no HTML, component name, script, style or arbitrary
 * URL field; text is text and React escapes it. A link may point only within the website.
 */


const PublicTextItemSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(500),
}).strict();

/** A card in a `capabilities` section. Its title is the link text when it has a link. */
const PublicCardItemSchema = PublicTextItemSchema.extend({ href: InternalHrefSchema.optional() }).strict();

/** How a `capabilities` section lays out its cards. Absent means `cards`, the original layout. */
export const CAPABILITIES_VARIANTS = ['cards', 'list'] as const;

const id = z.string().uuid();
/** An eyebrow is a small label above a heading; a business may not want one. */
const eyebrow = z.string().trim().max(100);

export const HERO_VARIANTS = ['centered', 'left', 'preview', 'panel'] as const;

/** How a `details` section sets out its items: ruled columns, numbered columns, numbered rows, a tinted panel, plain columns, or beside the heading. */
export const DETAIL_LAYOUTS = ['columns', 'stages', 'steps', 'panel', 'plain', 'beside'] as const;
export type DetailLayout = (typeof DETAIL_LAYOUTS)[number];
const DetailItemSchema = z.object({
  title: z.string().trim().max(120),
  body: z.string().trim().max(600),
  /** Smaller facts under the item; one without a title is a line of a list. */
  points: z.array(z.object({ title: z.string().trim().max(120), body: z.string().trim().min(1).max(500) }).strict()).min(1).max(12).optional(),
}).strict().refine((item) => item.title !== '' || item.body !== '', 'Give this item a title or some words.');

/** The working parts of GildOps' own website a page can place. */
export const LIVE_PARTS = ['plans', 'integrations', 'contact_form', 'consultation_form'] as const;
export type LivePart = (typeof LIVE_PARTS)[number];

/**
 * How a page moves, chosen in Studio and entirely optional: a page or section that says nothing
 * scrolls and stays still, as every page did before this existed. Only a choice is stored, never a
 * default, so `flow: 'scroll'` is not a value and an empty choice is refused.
 */
export const PAGE_FLOWS = ['stack', 'sideways', 'fade'] as const;
export type PageFlow = (typeof PAGE_FLOWS)[number];
/** How a section arrives the first time it comes into view. */
export const SECTION_ENTRANCES = ['rise', 'slide', 'grow', 'unfold', 'wipe'] as const;
export type SectionEntrance = (typeof SECTION_ENTRANCES)[number];

/** How much the stone breaks around the cracks themselves. */
export const FRACTURES = ['none', 'few', 'many'] as const;
export type Fractures = (typeof FRACTURES)[number];
/** How a crack is mended: the wide seam that leads through the page, a fine one, or a hairline no gold has filled. */
export const CRACK_WEIGHTS = ['seam', 'fine', 'hairline'] as const;
export type CrackWeight = (typeof CRACK_WEIGHTS)[number];

/** A place on a piece's edge: the piece by name, and how far round it, clockwise from its first corner. It moves with the piece. */
const OnPieceSchema = z.object({ piece: z.string().min(1).max(120), at: z.number().finite().min(0).max(1) }).strict();
/** A small break leaves another crack instead, from a share of the way along it. */
const OnCrackSchema = z.object({ crack: z.string().regex(/^[a-z0-9-]{1,40}$/), at: z.number().finite().min(0).max(1) }).strict();
/** Or a place in the stone, from where the crack starts, in hundredths of the page's width. */
const AwaySchema = z.object({ away: z.tuple([z.number().finite().min(-120).max(120), z.number().finite().min(-120).max(120)]) }).strict();
export const CrackSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  from: z.union([OnPieceSchema, OnCrackSchema]),
  to: z.union([OnPieceSchema, AwaySchema]),
  weight: z.enum(CRACK_WEIGHTS),
}).strict().refine((crack) => 'piece' in crack.from || 'away' in crack.to, 'A small break ends in the stone.');
export type Crack = z.infer<typeof CrackSchema>;

/** As many as a long page breaks into by itself, small breaks included, with room to add. */
export const MOST_CRACKS = 400;
/**
 * How a page's stone is broken, in the mended look. Everything absent is worked out from the page:
 * `cut` breaks it another way, and `cracks`, once there, are the only ones that run between pieces.
 */
export const StoneSchema = z.object({
  cut: z.string().regex(/^[a-z0-9]{1,16}$/).optional(),
  fractures: z.enum(FRACTURES).optional(),
  cracks: z.array(CrackSchema).max(MOST_CRACKS).optional(),
}).strict().refine((value) => value.cut !== undefined || value.fractures !== undefined || value.cracks !== undefined, 'Change how the stone is broken, or leave it out.');
export type Stone = z.infer<typeof StoneSchema>;

export const PagePresentationSchema = z.object({
  /** How one section hands over to the next on a wide window. Absent: ordinary scrolling. */
  flow: z.enum(PAGE_FLOWS).optional(),
  /** How the page's sections arrive. Absent: they do not move. */
  entrance: z.enum(SECTION_ENTRANCES).optional(),
  /** Before its closing the page is seen whole from further away, with these words beside it. */
  overview: z.object({ heading: z.string().trim().min(1).max(120), body: z.string().trim().max(300) }).strict().optional(),
  stone: StoneSchema.optional(),
}).strict().refine((value) => value.flow !== undefined || value.entrance !== undefined || value.overview !== undefined || value.stone !== undefined, 'Choose how the page moves, or leave it out.');
export type PagePresentation = z.infer<typeof PagePresentationSchema>;

/** A section's own arrival, in place of its page's; `none` keeps it still. Compositions and connected sections own their motion. */
const motion = z.object({ entrance: z.enum(['none', ...SECTION_ENTRANCES]) }).strict().optional();

/** What `#name` in a link reaches. The names some kinds already carry are not for the taking. */
export const DEFAULT_ANCHORS = ['products', 'how-it-works', 'contact'] as const;
const anchor = z.string().max(40).regex(/^[A-Za-z][A-Za-z0-9-]*$/).optional();

/**
 * Lead with the page's own actions, from the catalogue, where the page is a GildOps product's.
 * Anywhere else the section's first link leads, if it has one, as in a composition's intro.
 */
const pageActions = z.literal(true).optional();

/**
 * Every kind of section a page can hold. One entry per kind: adding a kind is adding one here, one
 * branch in `app.public_section_problem`, one definition in the section registry, one renderer and
 * one editor — and each of those is a map keyed by this union, so the compiler lists what is missing.
 */
export const WebsiteSectionSchema = z.discriminatedUnion('kind', [
  // A reference to a form, never a copy of one: the fields are read from the form's published
  // revision when the page is served.
  z.object({
    id, motion, anchor, kind: z.literal('form'),
    heading: z.string().trim().min(1).max(240),
    body: z.string().max(600),
    formId: z.string().uuid(),
  }).strict(),
  z.object({
    id, motion, anchor, kind: z.literal('hero'),
    variant: z.enum(HERO_VARIANTS),
    eyebrow,
    heading: z.string().trim().min(1).max(160),
    body: z.string().trim().min(1).max(600),
    primaryCta: PublicLinkSchema.optional(),
    pageActions,
    secondaryCta: PublicLinkSchema.optional(),
  }).strict(),
  z.object({
    id, motion, anchor, kind: z.literal('problem'),
    heading: z.string().trim().min(1).max(240),
    paragraphs: z.array(z.string().trim().min(1).max(600)).min(1).max(4),
  }).strict(),
  z.object({
    id, motion, anchor, kind: z.literal('content'),
    eyebrow,
    heading: z.string().trim().min(1).max(240),
    paragraphs: z.array(z.string().trim().min(1).max(800)).min(1).max(6),
  }).strict(),
  z.object({
    id, motion, anchor, kind: z.literal('capabilities'),
    variant: z.enum(CAPABILITIES_VARIANTS).optional(),
    eyebrow,
    heading: z.string().trim().min(1).max(240),
    body: z.string().trim().min(1).max(600),
    items: z.array(PublicCardItemSchema).min(1).max(9),
  }).strict(),
  z.object({
    id, motion, anchor, kind: z.literal('process'),
    eyebrow,
    heading: z.string().trim().min(1).max(240),
    items: z.array(z.object({
      step: z.string().trim().min(1).max(12),
      title: z.string().trim().min(1).max(120),
      body: z.string().trim().min(1).max(500),
    }).strict()).min(1).max(6),
  }).strict(),
  z.object({
    id, motion, anchor, kind: z.literal('trust'),
    eyebrow,
    heading: z.string().trim().min(1).max(240),
    items: z.array(PublicTextItemSchema).min(1).max(6),
  }).strict(),
  z.object({
    id, motion, anchor, kind: z.literal('cta'),
    heading: z.string().trim().min(1).max(240),
    body: z.string().trim().min(1).max(600),
    primaryCta: PublicLinkSchema.optional(),
    pageActions,
    secondaryCta: PublicLinkSchema.optional(),
  }).strict(),
  // Questions and answers, each opened by the reader.
  z.object({
    id, motion, anchor, kind: z.literal('faq'),
    heading: z.string().trim().min(1).max(240),
    items: z.array(z.object({
      question: z.string().trim().min(1).max(240),
      answer: z.string().trim().min(1).max(1200),
    }).strict()).min(1).max(20),
  }).strict(),
  // Facts under one heading, in one of the layouts below. Every item says something.
  z.object({
    id, motion, anchor, kind: z.literal('details'),
    layout: z.enum(DETAIL_LAYOUTS),
    heading: z.string().trim().max(240),
    body: z.string().trim().max(600),
    items: z.array(DetailItemSchema).max(12),
    /** A closing line under the items. */
    note: z.string().trim().max(600),
    link: PublicLinkSchema.optional(),
  }).strict(),
  // GildOps' own products (`lib/marketing/content.ts`): the words are authored, and each one's name
  // and actions come from the inventory, so a page never offers what the catalogue does not.
  z.object({
    id, motion, anchor, kind: z.literal('offerings'),
    heading: z.string().trim().min(1).max(240),
    body: z.string().trim().max(600),
    items: z.array(z.object({
      product: z.string().max(60).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      summary: z.string().trim().min(1).max(600),
      needs: z.string().trim().max(400),
      worksWith: z.string().trim().max(400),
    }).strict()).min(1).max(12).refine((items) => new Set(items.map((item) => item.product)).size === items.length, 'A product is listed once.'),
  }).strict(),
  // A working part of GildOps' website, drawn where it is placed: it reads its own data or takes a
  // visitor's request, so the revision holds only which one it is.
  z.object({ id, motion, anchor, kind: z.literal('live'), part: z.enum(LIVE_PARTS),
    /** What its place says while it is still on its way, where the page is stone. */
    gap: z.object({ title: z.string().trim().min(1).max(60), body: z.string().trim().max(120) }).strict().optional() }).strict(),
  // A visual composition: a validated visual document (`visual-document.ts`), the template version
  // it was made from, if any, and which parts of it differ from that version. It is the business's
  // own copy; editing the template never changes it.
  z.object({ id, kind: z.literal('composition'), ...CompositionSectionFields }).strict(),
  // Connected sections: adjacent full-width sections of content components joined by one network
  // of lines (`connected-sections.ts`). The business's own copy, made from a file or the starting one.
  z.object({ id, kind: z.literal('connected'), document: ConnectedDocumentSchema }).strict(),
]);

export type WebsiteSection = z.infer<typeof WebsiteSectionSchema>;
export type SectionKind = WebsiteSection['kind'];
export type SectionOf<K extends SectionKind> = Extract<WebsiteSection, { kind: K }>;
export type PublicLink = z.infer<typeof PublicLinkSchema>;

/** Every kind, in the order the chooser lists them when it has no better one. */
export const SECTION_KINDS = ['hero', 'content', 'capabilities', 'process', 'trust', 'problem', 'form', 'cta', 'faq', 'details', 'offerings', 'live', 'composition', 'connected'] as const satisfies readonly SectionKind[];

/**
 * Single-segment paths that already mean something on a business's own hostname. A page may not
 * take one. `app.public_site_reserved_slugs()` repeats this list in the database and a test
 * compares them.
 */
export const RESERVED_PAGE_SLUGS = [
  'forms', 'f', 'embed', 'portal', 'book', 'proposal', 'preview', 'api', 'auth', 'connect',
  'organizations', 'platform', 'settings', 'sites', 'login', 'sign-up', 'forgot-password',
  'reset-password', 'sign-in', 'sign-out', 'workflow-review',
] as const;

export const PAGE_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const WebsitePageSchema = z.object({
  /** A page's identity. Its path may change; navigation and everything else refer to this. */
  id,
  name: z.string().trim().min(1).max(80),
  /** The path below the site's root, one segment. The homepage has none: it lives at the root. */
  slug: z.string().max(60),
  isHome: z.boolean(),
  seoTitle: z.string().trim().min(1).max(70),
  seoDescription: z.string().trim().min(1).max(180),
  /** How the page moves. Absent: ordinary scrolling, nothing moves. */
  presentation: PagePresentationSchema.optional(),
  sections: z.array(WebsiteSectionSchema).max(60),
  /**
   * On GildOps' own website: this page takes the place of the built-in one at its path
   * (`lib/marketing/pages.ts`), and nothing from it is added.
   */
  complete: z.literal(true).optional(),
}).strict();

export type WebsitePage = z.infer<typeof WebsitePageSchema>;

export const NavigationTargetSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('page'), pageId: id }).strict(),
  // An external link is its own typed thing, never a URL typed into a page's slot.
  z.object({ type: z.literal('external'), href: z.string().trim().regex(/^https:\/\/[^\s<>"]{3,250}$/) }).strict(),
]);

export const NavigationItemSchema = z.object({
  id,
  label: z.string().trim().min(1).max(60),
  target: NavigationTargetSchema,
}).strict();

export type NavigationItem = z.infer<typeof NavigationItemSchema>;
export type NavigationTarget = z.infer<typeof NavigationTargetSchema>;

/**
 * What surrounds every page of GildOps' own website: its header, its footer and its colours. The
 * site's code holds a complete frame (`lib/marketing/navigation.ts`, `globals.css`), and a revision
 * stores only what was changed from it, so an absent part is always the built-in one and nothing
 * here is ever empty. A business's website takes its header from its navigation and its colours
 * from Branding, so it has no frame; the database refuses one there.
 */
const hexColour = z.string().regex(/^#[0-9a-f]{6}$/, 'A colour is a hex value such as #d6ac43.');
const chosen = <T extends Record<string, unknown>>(value: T) => Object.values(value).some((entry) => entry !== undefined);
const EMPTY_FRAME = 'Leave out what was not changed.';

/** The colours that differ between a light and a dark screen, by what they are for. */
export const THEME_ROLES = ['page', 'text', 'panel', 'band', 'quiet', 'detail'] as const;
export type ThemeRole = (typeof THEME_ROLES)[number];
const ThemeSchemeSchema = z.object(Object.fromEntries(THEME_ROLES.map((role) => [role, hexColour.optional()])) as Record<ThemeRole, z.ZodOptional<typeof hexColour>>)
  .strict().refine(chosen, EMPTY_FRAME);

/**
 * What GildOps' website is made of. Absent: porcelain pieces joined with gold, the built-in look.
 * `mended`: the whole page is one slab of stone, broken and joined with gold, that the pieces
 * are cut from. `plain`: straight panels on a grid, with nothing broken. The content is the same in
 * each; its geometry is worked out for the look, so a page is never left with another look's gaps.
 */
export const SITE_LOOKS = ['mended', 'plain'] as const;
export type SiteLook = (typeof SITE_LOOKS)[number];

export const FRAME_LIMITS = { headerLinks: 8, columns: 4, columnLinks: 12 } as const;

export const SiteFrameSchema = z.object({
  look: z.enum(SITE_LOOKS).optional(),
  header: z.object({
    /** `false` takes the Products menu, which lists the catalogue, out of the header. */
    products: z.literal(false).optional(),
    links: z.array(PublicLinkSchema).max(FRAME_LIMITS.headerLinks).optional(),
    /** The one primary action. */
    action: PublicLinkSchema.optional(),
  }).strict().refine(chosen, EMPTY_FRAME).optional(),
  footer: z.object({
    columns: z.array(z.object({
      heading: z.string().trim().min(1).max(40),
      links: z.array(PublicLinkSchema).min(1).max(FRAME_LIMITS.columnLinks),
    }).strict()).max(FRAME_LIMITS.columns),
  }).strict().optional(),
  theme: z.object({
    light: ThemeSchemeSchema.optional(),
    dark: ThemeSchemeSchema.optional(),
    /** The primary action and the site's own metal; its lighter and darker tones follow it. */
    gold: hexColour.optional(),
    footer: hexColour.optional(),
    /** The closing band; its two smaller pieces follow it. */
    closing: hexColour.optional(),
  }).strict().refine(chosen, EMPTY_FRAME).optional(),
}).strict().refine(chosen, EMPTY_FRAME);
export type SiteFrame = z.infer<typeof SiteFrameSchema>;

/** Why this content cannot be saved, in words a person can act on; null when it can. */
export function websiteContentProblem(content: { pages: WebsitePage[]; navigation: NavigationItem[] }): string | null {
  const pageIds = new Set<string>();
  const slugs = new Set<string>();
  const sectionIds = new Set<string>();
  let homes = 0;
  for (const page of content.pages) {
    if (pageIds.has(page.id)) return 'Two pages share an id.';
    pageIds.add(page.id);
    if (page.isHome) {
      homes += 1;
      if (page.slug !== '') return 'The homepage lives at the root and has no path of its own.';
    } else {
      if (!PAGE_SLUG_PATTERN.test(page.slug)) return `The path of “${page.name}” may use lowercase letters, numbers and hyphens.`;
      if ((RESERVED_PAGE_SLUGS as readonly string[]).includes(page.slug)) return `/${page.slug} is used by the platform. Choose another path for “${page.name}”.`;
      if (slugs.has(page.slug)) return `Two pages use the path /${page.slug}.`;
      slugs.add(page.slug);
    }
    const anchors = new Set<string>(DEFAULT_ANCHORS);
    for (const section of page.sections) {
      if (sectionIds.has(section.id)) return 'Two sections share an id.';
      sectionIds.add(section.id);
      if (section.kind === 'details' && !section.heading && !section.items.length) return `A section of “${page.name}” says nothing yet.`;
      if (!('anchor' in section) || section.anchor === undefined) continue;
      if (anchors.has(section.anchor)) return `Another section of “${page.name}” already uses the link name #${section.anchor}.`;
      anchors.add(section.anchor);
    }
    if (page.complete && page.isHome) return 'The homepage has no built-in page to replace.';
    // A composition that opens the page holds its main heading; it replaces the page's hero rather
    // than repeating it, so the page's heading has one source.
    const openings = page.sections.filter((section) => section.kind === 'composition' && opensPage(section.document)).length;
    if (openings > 0 && openings + page.sections.filter((section) => section.kind === 'hero').length > 1) {
      return `“${page.name}” has more than one main heading. A composition that opens the page takes the place of its hero.`;
    }
  }
  if (homes !== 1) return 'A website has exactly one homepage.';
  const itemIds = new Set<string>();
  for (const item of content.navigation) {
    if (itemIds.has(item.id)) return 'Two navigation items share an id.';
    itemIds.add(item.id);
    if (item.target.type === 'page' && !pageIds.has(item.target.pageId)) return `“${item.label}” points at a page that no longer exists.`;
  }
  return null;
}

export const WebsiteContentSchema = z.object({
  pages: z.array(WebsitePageSchema).min(1).max(50),
  navigation: z.array(NavigationItemSchema).max(20),
  /** Absent: this website has no frame of its own to change. Null: it has one, unchanged. */
  frame: SiteFrameSchema.nullable().optional(),
}).strict().superRefine((content, context) => {
  const problem = websiteContentProblem(content);
  if (problem) context.addIssue({ code: z.ZodIssueCode.custom, message: problem });
});

export type WebsiteContent = z.infer<typeof WebsiteContentSchema>;

const ProfileSchema = z.object({
  displayName: z.string(),
  tagline: z.string().nullable(),
  intro: z.string().nullable(),
  contactEmail: z.string().nullable(),
  contactPhone: z.string().nullable(),
  address: z.string().nullable(),
}).strict();

const BrandSchema = z.object({
  accent: z.string().nullable(),
  headingFont: z.enum(['sans', 'serif', 'mono']),
  bodyFont: z.enum(['sans', 'serif', 'mono']),
  logoPath: z.string().nullable(),
}).strict();

/**
 * One whole website at one revision: every page, the navigation, and the published forms the
 * sections name. A page is chosen from it by the caller, so a single read can never mix revisions.
 */
export const PublicWebsiteSnapshotSchema = z.object({
  siteId: z.string().uuid(),
  organizationId: z.string().uuid(),
  revisionId: z.string().uuid(),
  revisionNumber: z.number().int().positive(),
  status: z.enum(['draft', 'in_review', 'saved', 'published', 'archived', 'discarded']),
  pages: z.array(WebsitePageSchema),
  navigation: z.array(NavigationItemSchema),
  /** Present only when GildOps' website has changed its frame. */
  frame: SiteFrameSchema.optional(),
  /** The published forms the sections name, by form id — read from the forms, not stored in the website. */
  forms: z.record(z.string().uuid(), FormPublicationSchema).default({}),
  profile: ProfileSchema,
  brand: BrandSchema,
}).strict();

export type PublicWebsiteSnapshot = z.infer<typeof PublicWebsiteSnapshotSchema>;

/** GildOps' own root: the home page of its published site, which is all the platform root renders. */
export const PublicSiteProjectionSchema = z.object({
  siteId: z.string().uuid(),
  organizationId: z.string().uuid(),
  pageId: z.string().uuid(),
  revisionId: z.string().uuid(),
  revisionNumber: z.number().int().positive(),
  seoTitle: z.string(),
  seoDescription: z.string(),
  /** Present only when the page has chosen how it moves. */
  presentation: PagePresentationSchema.optional(),
  /** Present only when the page takes the place of the built-in one. */
  complete: z.literal(true).optional(),
  /** Present only when the website has changed its frame. */
  frame: SiteFrameSchema.optional(),
  sections: z.array(WebsiteSectionSchema),
  forms: z.record(z.string().uuid(), FormPublicationSchema).default({}),
  profile: ProfileSchema,
  brand: BrandSchema,
}).strict();

export type PublicSiteProjection = z.infer<typeof PublicSiteProjectionSchema>;

/** A starting point. Templates carry no ids and name their navigation targets by slug. */
export const SiteTemplateSchema = z.object({
  key: z.string(),
  name: z.string(),
  description: z.string(),
  category: z.string(),
  pages: z.array(z.object({
    name: z.string(), slug: z.string(), isHome: z.boolean(), seoTitle: z.string(), seoDescription: z.string(),
    sections: z.array(z.record(z.string(), z.unknown())),
  })),
  navigation: z.array(z.object({
    label: z.string(),
    target: z.object({ type: z.literal('page'), slug: z.string() }),
  })),
});
export type SiteTemplate = z.infer<typeof SiteTemplateSchema>;

export const PageTemplateSchema = z.object({
  key: z.string(), name: z.string(), description: z.string(), category: z.string(),
  page: z.object({
    name: z.string(), slug: z.string(), isHome: z.boolean(), seoTitle: z.string(), seoDescription: z.string(),
    sections: z.array(z.record(z.string(), z.unknown())),
  }),
});
export type PageTemplate = z.infer<typeof PageTemplateSchema>;

export const SectionPatternSchema = z.object({
  key: z.string(), name: z.string(), description: z.string(),
  kind: z.enum(['hero', 'problem', 'content', 'capabilities', 'process', 'trust', 'cta']),
  section: z.record(z.string(), z.unknown()),
});
export type SectionPattern = z.infer<typeof SectionPatternSchema>;

export const SiteTemplatesSchema = z.array(SiteTemplateSchema);
export const PageTemplatesSchema = z.array(PageTemplateSchema);
export const SectionPatternsSchema = z.array(SectionPatternSchema);

/**
 * Which renderer draws a site. GildOps' own marketing site has code-owned compositions; every other
 * site is drawn in the business website frame. Chosen by the database from platform settings,
 * never from a revision's content.
 */
export const SiteExperienceSchema = z.enum(['gildops_marketing', 'organization_website']);
export type SiteExperience = z.infer<typeof SiteExperienceSchema>;

export const RevisionStatusSchema = z.enum(['draft', 'in_review', 'saved', 'published', 'archived', 'discarded']);

const RevisionSchema = z.object({
  id: z.string().uuid(), number: z.number().int(), status: RevisionStatusSchema,
  pages: z.array(WebsitePageSchema), navigation: z.array(NavigationItemSchema), createdAt: z.string(),
  /** As in `WebsiteContentSchema`: absent where there is no frame to change, null while it is the built-in one. */
  frame: SiteFrameSchema.nullable().optional(),
  /** `migration` when a GildOps release wrote it; `account` when someone did in Studio. */
  createdSource: z.enum(['migration', 'account']).default('account'),
  updatedAt: z.string().nullable().optional(),
  submittedAt: z.string().nullable().optional(), publishedAt: z.string().nullable().optional(),
  /** The published revision this draft was started from (null: nothing was published, or not recorded). */
  baseRevisionId: z.string().uuid().nullable().default(null),
  baseRevisionNumber: z.number().int().nullable().default(null),
  copiedFromRevisionId: z.string().uuid().nullable().default(null),
  copiedFromRevisionNumber: z.number().int().nullable().default(null),
  /** A working revision started before the currently published one. */
  stale: z.boolean().default(false),
});

/** Who a client's website speaks for, while it is built in somebody else's account. */
export const ClientIdentitySchema = z.object({
  customerId: z.string().uuid(),
  displayName: z.string(), tagline: z.string().nullable().default(null), intro: z.string().nullable().default(null),
  contactEmail: z.string().nullable().default(null), contactPhone: z.string().nullable().default(null),
  address: z.string().nullable().default(null), accent: z.string().nullable().default(null),
});
export type ClientIdentity = z.infer<typeof ClientIdentitySchema>;

export const ShareResponseSchema = z.enum(['approved', 'changes_requested']);

/** A private link to one version, and what whoever holds it answered. */
const ShareSchema = z.object({
  id: z.string().uuid(), token: z.string(), revisionId: z.string().uuid(), number: z.number().int(),
  recipient: z.string().nullable(), createdAt: z.string(), expiresAt: z.string(), viewedAt: z.string().nullable(),
  response: ShareResponseSchema.nullable(), note: z.string().nullable(), respondedName: z.string().nullable(), respondedAt: z.string().nullable(),
  answers: z.array(z.object({ number: z.number().int(), response: ShareResponseSchema, note: z.string().nullable(), name: z.string(), at: z.string() })),
}).transform((share) => ({ ...share, ended: Date.parse(share.expiresAt) <= Date.now() }));
export type SiteShare = z.infer<typeof ShareSchema>;

/** One website a business is building for a customer, as a list shows it. */
export const ClientWebsitesSchema = z.array(z.object({
  siteId: z.string().uuid(), customerId: z.string().uuid(), name: z.string(),
  versionId: z.string().uuid(), versionNumber: z.number().int(), status: RevisionStatusSchema, savedAt: z.string(),
  response: ShareResponseSchema.nullable(), respondedAt: z.string().nullable(), answeredVersionNumber: z.number().int().nullable(),
}));
export type ClientWebsite = z.infer<typeof ClientWebsitesSchema>[number];

/** What a private link opens: one version, who sent it, and the answer so far. */
export const SharedSiteSchema = z.object({
  site: PublicWebsiteSnapshotSchema, experience: SiteExperienceSchema, from: z.string(), recipient: z.string().nullable(),
  response: ShareResponseSchema.nullable(), note: z.string().nullable(), respondedName: z.string().nullable(), respondedAt: z.string().nullable(),
});
export type SharedSite = z.infer<typeof SharedSiteSchema>;

/** What the editor reads: the published revision, the one working revision, the history and the links. */
export const WebsiteEditorStateSchema = z.object({
  siteId: z.string().uuid(),
  experience: SiteExperienceSchema.default('organization_website'),
  /** The customer it is for; null for the business's own website. */
  client: ClientIdentitySchema.nullable().default(null),
  shares: z.array(ShareSchema).default([]),
  published: RevisionSchema.nullable(),
  working: RevisionSchema.nullable(),
  history: z.array(z.object({
    id: z.string().uuid(), number: z.number().int(), status: RevisionStatusSchema, createdAt: z.string(),
    createdSource: z.enum(['migration', 'account']).default('account'),
    publishedAt: z.string().nullable(), archivedAt: z.string().nullable(),
    discardedAt: z.string().nullable().default(null),
    updatedAt: z.string().nullable().default(null),
    name: z.string().nullable().default(null),
    savedBy: z.string().nullable().default(null),
    copiedFromRevisionNumber: z.number().int().nullable().default(null),
  })),
});

/** Where one revision stands, read beside its snapshot by the private preview. */
export const RevisionContextSchema = z.object({
  experience: SiteExperienceSchema,
  revisionId: z.string().uuid(),
  number: z.number().int(),
  status: RevisionStatusSchema,
  createdSource: z.enum(['migration', 'account']),
  stale: z.boolean(),
  publishedRevisionId: z.string().uuid().nullable(),
  publishedRevisionNumber: z.number().int().nullable(),
});
export type RevisionContext = z.infer<typeof RevisionContextSchema>;
