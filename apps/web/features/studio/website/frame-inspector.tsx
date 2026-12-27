'use client';

import type { ReactNode } from 'react';
import { FRAME_LIMITS, type PublicLink, type PublicWebsiteSnapshot, type SiteFrame, type SiteLook, type ThemeRole } from '@/lib/domain/public-site/schema';
import type { SiteExperience } from '@/lib/domain/public-site/public-site';
import { Button, ButtonLink } from '@/components/controls/button';
import { ErrorText, FieldLabel, Hint, TextInput } from '@/components/controls/inputs';
import { SelectField } from '@/components/controls/select-field';
import { AA_TEXT, contrastRatio } from '@/lib/domain/branding/palette';
import { LINK_DESTINATIONS, marketingFrame, type FrameLink } from '@/lib/marketing/navigation';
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

function LinkFields({ name, link, onChange }: { name: string; link: FrameLink; onChange: (link: PublicLink) => void }) {
  const known = LINK_DESTINATIONS.some((entry) => entry.href === link.href);
  const options = LINK_DESTINATIONS.map((entry) => ({ value: entry.href, label: entry.label }));
  return (
    <>
      <FieldLabel className="grid gap-1 text-sm">
        Label
        <TextInput value={link.label} maxLength={80} aria-label={`${name} label`} onChange={(event) => onChange({ href: link.href, label: event.target.value })} />
      </FieldLabel>
      <FieldLabel className="grid gap-1 text-sm">
        Leads to
        <SelectField value={link.href} aria-label={`${name} destination`} onValueChange={(href) => onChange({ label: link.label, href })} options={known ? options : [{ value: link.href, label: link.href }, ...options]} />
      </FieldLabel>
    </>
  );
}

/** An ordered list of links, each to a page this site serves. The whole list is stored once any of it changes. */
function LinkList({ name, links, min = 0, max, onChange }: { name: string; links: readonly FrameLink[]; min?: number; max: number; onChange: (links: PublicLink[]) => void }) {
  const list = links.map(({ href, label }) => ({ href, label }));
  const swap = (index: number, other: number) => onChange(list.map((entry, position) => (position === index ? list[other]! : position === other ? list[index]! : entry)));
  return (
    <div className="grid gap-3">
      <ol className="grid gap-3">
        {list.map((link, index) => (
          <li key={index} className="grid gap-2 rounded-md border border-border p-3">
            <LinkFields name={`${name} ${index + 1}`} link={link} onChange={(next) => onChange(list.map((entry, position) => (position === index ? next : entry)))} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" tone="secondary" size="small" disabled={index === 0} aria-label={`Move ${link.label} up`} onClick={() => swap(index, index - 1)}>Move up</Button>
              <Button type="button" tone="secondary" size="small" disabled={index === list.length - 1} aria-label={`Move ${link.label} down`} onClick={() => swap(index, index + 1)}>Move down</Button>
              <Button type="button" tone="text" size="small" disabled={list.length <= min} aria-label={`Remove ${link.label}`} onClick={() => onChange(list.filter((_, position) => position !== index))}>Remove</Button>
            </div>
          </li>
        ))}
      </ol>
      <div><Button type="button" tone="secondary" size="small" disabled={list.length >= max} onClick={() => onChange([...list, { label: 'New link', href: '/' }])}>Add link</Button></div>
    </div>
  );
}

function BuiltIn({ changed, onReset, children }: { changed: boolean; onReset: () => void; children: string }) {
  return changed ? <div><Button type="button" tone="text" size="small" onClick={onReset}>{children}</Button></div> : null;
}

/** GildOps' own header: the Products menu lists the catalogue, and everything beside it is the draft's. */
function HeaderContent({ content, onChange }: { content: SiteFrame | null; onChange: (header: SiteFrame['header'] | undefined) => void }) {
  const { header } = marketingFrame(content);
  return (
    <div className="grid gap-4">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={header.products} onChange={(event) => onChange({ products: event.target.checked ? undefined : false })} />
        Products menu
      </label>
      <LinkList name="Header link" links={header.links} max={FRAME_LIMITS.headerLinks} onChange={(links) => onChange({ links })} />
      <fieldset className="grid gap-2 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium">Main button</legend>
        <LinkFields name="Main button" link={header.action} onChange={(action) => onChange({ action })} />
      </fieldset>
      <BuiltIn changed={content?.header !== undefined} onReset={() => onChange(undefined)}>Use the built-in header</BuiltIn>
    </div>
  );
}

function FooterContent({ content, onChange }: { content: SiteFrame | null; onChange: (footer: SiteFrame['footer'] | undefined) => void }) {
  const columns = marketingFrame(content).footer.columns.map((column) => ({ heading: column.heading, links: column.links.map(({ href, label }) => ({ href, label })) }));
  const set = (index: number, change: Partial<(typeof columns)[number]>) => onChange({ columns: columns.map((column, position) => (position === index ? { ...column, ...change } : column)) });
  return (
    <div className="grid gap-4 border-t border-border pt-4">
      <h4 className="text-sm font-semibold">Link columns</h4>
      {columns.map((column, index) => (
        <details key={index} className="rounded-md border border-border p-3">
          <summary className="cursor-pointer text-sm font-medium">{column.heading || `Column ${index + 1}`}</summary>
          <div className="mt-3 grid gap-3">
            <FieldLabel className="grid gap-1 text-sm">
              Heading
              <TextInput value={column.heading} maxLength={40} aria-label={`Column ${index + 1} heading`} onChange={(event) => set(index, { heading: event.target.value })} />
            </FieldLabel>
            <LinkList name={`${column.heading} link`} links={column.links} min={1} max={FRAME_LIMITS.columnLinks} onChange={(links) => set(index, { links })} />
            <div><Button type="button" tone="danger" size="small" onClick={() => onChange({ columns: columns.filter((_, position) => position !== index) })}>Remove column</Button></div>
          </div>
        </details>
      ))}
      <div><Button type="button" tone="secondary" size="small" disabled={columns.length >= FRAME_LIMITS.columns} onClick={() => onChange({ columns: [...columns, { heading: 'New column', links: [{ label: 'Home', href: '/' }] }] })}>Add column</Button></div>
      <BuiltIn changed={content?.footer !== undefined} onReset={() => onChange(undefined)}>Use the built-in columns</BuiltIn>
    </div>
  );
}

/** The built-in colours, as `globals.css` declares them for `[data-marketing-site]`; a test holds the two together. */
export const BUILT_IN_THEME: { light: Record<ThemeRole, string>; dark: Record<ThemeRole, string>; gold: string; footer: string; closing: string } = {
  light: { page: '#f5f7fa', text: '#15191f', panel: '#ffffff', band: '#e9edf3', quiet: '#59616d', detail: '#2447a6' },
  dark: { page: '#11151d', text: '#f5f7fa', panel: '#1a202b', band: '#222b3a', quiet: '#b3bdcb', detail: '#9db3f0' },
  gold: '#d6ac43',
  footer: '#11151d',
  closing: '#0e1218',
};
const ROLE_LABELS: Record<ThemeRole, string> = { page: 'Page', text: 'Text', panel: 'Panels', band: 'Tinted sections', quiet: 'Secondary text', detail: 'Small details' };

function ColourField({ label, value, builtIn, onChange }: { label: string; value: string | undefined; builtIn: string; onChange: (value: string | undefined) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 text-sm">
      <label className="flex min-w-0 items-center gap-3">
        <input type="color" value={value ?? builtIn} onChange={(event) => onChange(event.target.value === builtIn ? undefined : event.target.value)} className="h-8 w-10 shrink-0 cursor-pointer rounded border border-border bg-transparent disabled:cursor-not-allowed" />
        {label}
      </label>
      {value ? <Button type="button" tone="text" size="small" aria-label={`Use the built-in colour for ${label}`} onClick={() => onChange(undefined)}>Reset</Button> : null}
    </div>
  );
}

/** Text that would be hard to read, named with the ground it sits on. */
function hardToRead(colours: Record<ThemeRole, string>): string[] {
  return (['text', 'quiet', 'detail'] as const).flatMap((role) => (['page', 'panel', 'band'] as const).flatMap((ground) => {
    const ratio = contrastRatio(colours[role], colours[ground]);
    return ratio < AA_TEXT ? [`${ROLE_LABELS[role]} on ${ROLE_LABELS[ground].toLowerCase()} is hard to read (${ratio.toFixed(1)}:1, needs ${AA_TEXT}:1).`] : [];
  }));
}

/** The colours of every page of GildOps' website. Each starts as the built-in one and only a change is stored. */
const LOOK_OPTIONS = [
  { value: 'porcelain', label: 'Porcelain and gold' },
  { value: 'mended', label: 'Mended stone' },
  { value: 'plain', label: 'Plain panels' },
] as const;

export function ColoursInspector({ look, onLook, theme, onChange }: { look: SiteLook | null; onLook: (look: SiteLook | null) => void; theme: SiteFrame['theme']; onChange: (theme: SiteFrame['theme'] | undefined) => void }) {
  const roles = Object.keys(ROLE_LABELS) as ThemeRole[];
  return (
    <div className="grid gap-5">
      <h3 className="font-semibold">Look and material</h3>
      <FieldLabel className="grid gap-1 text-sm">
        Look
        <SelectField value={look ?? 'porcelain'} onValueChange={(next) => onLook(next === 'porcelain' ? null : next as SiteLook)} options={[...LOOK_OPTIONS]} />
      </FieldLabel>
      <div className="grid gap-2">
        <ColourField label="Gold and main button" value={theme?.gold} builtIn={BUILT_IN_THEME.gold} onChange={(gold) => onChange({ gold })} />
        <ColourField label="Footer" value={theme?.footer} builtIn={BUILT_IN_THEME.footer} onChange={(footer) => onChange({ footer })} />
        {look === 'mended' ? null : <ColourField label="Closing band" value={theme?.closing} builtIn={BUILT_IN_THEME.closing} onChange={(closing) => onChange({ closing })} />}
      </div>
      {look === 'mended' ? <Hint className="text-xs">The page stands on stone, so these colour the header and footer.</Hint> : null}
      {(['light', 'dark'] as const).map((scheme) => (
        <div key={scheme} className="grid gap-2 border-t border-border pt-4">
          <h4 className="text-sm font-semibold">{scheme === 'light' ? 'On light screens' : 'On dark screens'}</h4>
          {roles.map((role) => (
            <ColourField key={role} label={ROLE_LABELS[role]} value={theme?.[scheme]?.[role]} builtIn={BUILT_IN_THEME[scheme][role]} onChange={(value) => onChange({ [scheme]: { ...theme?.[scheme], [role]: value } })} />
          ))}
          {hardToRead({ ...BUILT_IN_THEME[scheme], ...theme?.[scheme] }).map((problem) => <ErrorText key={problem}>{problem}</ErrorText>)}
        </div>
      ))}
      <Hint className="text-xs">A composition keeps the materials and gold set in its own inspector.</Hint>
      <BuiltIn changed={theme !== undefined} onReset={() => onChange(undefined)}>Use the built-in colours</BuiltIn>
    </div>
  );
}

/**
 * The header every page shares: the logo and name come from Branding and the public profile;
 * the links are the draft's navigation on a business's website, and its frame on GildOps' own.
 */
export function HeaderInspector({ clientDetails, organizationId, experience, profile, navigation, content, onChange }: {
  /** On a client's website, what opens the details its header and footer show. */
  clientDetails?: ReactNode;
  organizationId: string;
  experience: SiteExperience;
  profile: Profile;
  /** The navigation editor, for a website whose header draws the draft's navigation. */
  navigation: ReactNode;
  /** What GildOps' draft changed from the built-in frame; undefined where there is none to change. */
  content?: SiteFrame | null;
  onChange: (header: SiteFrame['header'] | undefined) => void;
}) {
  return (
    <div className="grid gap-5">
      <h3 className="font-semibold">Header</h3>
      <div className="grid gap-3">
        <Facts rows={[{ label: 'Name', value: profile.displayName }]} />
        <div className="flex flex-wrap gap-2">
          {clientDetails ?? <ButtonLink tone="secondary" size="small" href={`/organizations/${organizationId}/settings/branding`}>Edit logo and colours</ButtonLink>}
        </div>
      </div>
      <div className="grid gap-3 border-t border-border pt-4">
        <h4 className="text-sm font-semibold">Navigation</h4>
        {experience === 'gildops_marketing'
          ? content === undefined ? <Hint>These links cannot be changed yet. The database needs its latest update.</Hint> : <HeaderContent content={content} onChange={onChange} />
          : navigation}
      </div>
    </div>
  );
}

/**
 * The footer every page shares. Its contact details are the business's public profile, not part of
 * the draft, so they are shown here and changed in Settings → Public profile.
 */
export function FooterInspector({ clientDetails, organizationId, experience, profile, content, onChange }: {
  /** On a client's website, what opens the details its header and footer show. */
  clientDetails?: ReactNode;
  organizationId: string;
  experience: SiteExperience;
  profile: Profile;
  content?: SiteFrame | null;
  onChange: (footer: SiteFrame['footer'] | undefined) => void;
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
          {clientDetails ?? <ButtonLink tone="secondary" size="small" href={`/organizations/${organizationId}/settings/public-profile`}>Edit public profile</ButtonLink>}
        </div>
        {clientDetails ? null : <Hint className="text-xs">{LIVE_AT_ONCE}</Hint>}
      </div>
      {experience === 'gildops_marketing' && content !== undefined ? <FooterContent content={content} onChange={onChange} /> : null}
    </div>
  );
}
