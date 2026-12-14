import { Puzzle } from 'lucide-react';
import { BrandMark } from '@/components/display/brand-mark';
import { GENERATED_APP_MARKS, GENERATED_MARKS } from '@/features/administration/brand/marks.generated';

/**
 * One child app's identity, inside a suite connector (Google Workspace, Microsoft 365).
 *
 * **Resolved by `connectorKey` + `appKey` together, never by `appKey` alone.** Two suites seed the
 * same app key for two different real apps — both a `google_workspace` and a `microsoft_365`
 * connector have a `calendar` app, and they are not the same product. `GENERATED_APP_MARKS` is
 * keyed `${connectorKey}:${appKey}` for exactly that reason (checked-in static SVG data — see
 * `scripts/brand-icons/extract.mjs`); looking up `appKey` on its own would hand one suite's
 * identity to the other's app the moment two suites share a key, which they already do.
 *
 * **Falls back to the parent connector's own identity (its compact symbol where it has one), then to a generic glyph.** An app this
 * platform has not curated a distinct mark for uses its suite's identity. This also covers
 * suite APIs that have no separate product logo.
 */
export function ConnectorAppIcon({
  connectorKey,
  appKey,
  label,
  size = 'small',
}: {
  connectorKey?: string;
  appKey: string;
  label: string;
  size?: 'small' | 'default' | 'large';
}) {
  const own = connectorKey ? GENERATED_APP_MARKS[`${connectorKey}:${appKey}`] : undefined;
  if (own) return <BrandMark label={label} mark={own} size={size} />;

  // The suite's compact symbol first: its full mark can be a wide wordmark, unreadable at icon size.
  const parent = connectorKey ? GENERATED_MARKS[`${connectorKey}:symbol`] ?? GENERATED_MARKS[connectorKey] : undefined;
  if (parent) return <BrandMark label={label} mark={parent} size={size} />;

  return <BrandMark label={label} icon={<Puzzle className="size-4" />} size={size} />;
}
