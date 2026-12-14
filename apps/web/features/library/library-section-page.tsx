import { AppPage } from '@/components/layout/app-page';
import { CollectionHeader } from '@/components/patterns/collection-header';
import { EmptyState } from '@/components/surfaces/section';
import { LibraryNav } from '@/features/library/library-nav';
import { libraryHref, type LibrarySectionKey } from '@/lib/route/library';
import { areaLabel } from '@/lib/navigation/workspaces';
import { Card } from '@/components/surfaces/card';
import { PanelState } from '@/components/operational/primitives';
import type { ReactNode } from 'react';

/**
 * The shared frame every Library section page renders: the crumb back to Library, the section
 * tab bar, and a major empty state — every one of these destinations is genuinely empty today, so
 * `description` explains what the destination is *for* beside the state that says it holds
 * nothing yet, rather than as a `PageHeader` sentence nobody reads before an empty page. Storage,
 * uploads, media processing, templates, collections, knowledge indexing and external sources are
 * later Library slices — this frame is what each of those fills in, not a placeholder for them.
 */
export function LibrarySectionPage({
  organizationId,
  active,
  label,
  description,
  empty,
  restricted,
  children,
}: {
  organizationId: string;
  active: Exclude<LibrarySectionKey, 'home'>;
  label: string;
  description: string;
  empty: string;
  /** Said instead of the empty state when the section holds something this person's role keeps from them. */
  restricted?: string;
  /** What the section holds, when it holds something this person may see; otherwise the empty state draws. */
  children?: ReactNode;
}) {
  return (
    <AppPage>
      <CollectionHeader title={label} crumbs={[{ label: areaLabel('library'), href: libraryHref(organizationId, 'files') }]} meta={<LibraryNav organizationId={organizationId} active={active} />} />
      {children ?? <LibrarySectionState empty={empty} description={description} restricted={restricted} />}
    </AppPage>
  );
}

/**
 * What a Library section draws when it shows nothing to this person. Restricted is about the viewer,
 * not the data, so it never draws as the empty state, and the line saying what the section is for
 * belongs to the empty state alone.
 */
export function LibrarySectionState({ empty, description, restricted }: { empty: string; description: string; restricted?: string }) {
  return <Card>{restricted ? <PanelState kind="restricted">{restricted}</PanelState> : <EmptyState title={empty} description={description} />}</Card>;
}
