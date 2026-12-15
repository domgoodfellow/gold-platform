import { FileUp } from 'lucide-react';
import { Badge } from '@/components/display/data';
import { ConnectorAppIcon } from '../catalogue/connector-app-icons';
import { formatDateTime, formatDay, resourceApp, resourceKindLabel, resourceProvider, type StatusTone } from './resource-presentation';

/**
 * A resource's mark: its application's where one is curated (Google Sheets), else its provider's,
 * else a generic glyph; an upload gets the upload glyph. Decorative: the kind is always written beside it.
 */
export function ResourceIcon({ resourceType, connectorKey }: { resourceType: string; connectorKey?: string | null }) {
  if (resourceType === 'file_upload') return <FileUp aria-hidden className="size-4 shrink-0 text-muted" />;
  const provider = connectorKey ?? resourceProvider(resourceType) ?? undefined;
  return (
    <span aria-hidden className="inline-flex shrink-0">
      <ConnectorAppIcon connectorKey={provider} appKey={resourceApp(resourceType) ?? ''} label={resourceKindLabel(resourceType)} size="small" />
    </span>
  );
}

export function StatusBadge({ status }: { status: { label: string; tone: StatusTone } }) {
  return <Badge tone={status.tone}>{status.label}</Badge>;
}

/**
 * An instant in the business's time zone. `day` shows the date alone and still says the exact time
 * to assistive technology and on hover; `minute` shows both.
 */
export function Timestamp({ value, timeZone, precision = 'day' }: { value: string; timeZone: string; precision?: 'day' | 'minute' }) {
  const exact = formatDateTime(value, timeZone);
  if (precision === 'minute') return <time dateTime={value} className="whitespace-nowrap tabular-nums">{exact}</time>;
  return (
    <time dateTime={value} title={exact} className="whitespace-nowrap tabular-nums">
      <span aria-hidden>{formatDay(value, timeZone)}</span>
      <span className="sr-only">{exact}</span>
    </time>
  );
}
