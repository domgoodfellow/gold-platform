'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { Toolbar } from '@/components/display/data';
import { useOptionalWorkspaceRail } from '@/components/panels/workspace-right-rail';
import { ActivityList } from './activity-list';
import { loadOrganizationActivityAction, type ActivityResult } from './organization-activity-actions';

/**
 * Global organization Activity. Opened from the header it shows everything this person may see;
 * opened from a record or a business area (`openActivity`) it is narrowed to that, says so, and can
 * be cleared back to everything. One feed either way: nothing here is a second activity list.
 */
export function OrganizationActivity({ organizationId, timezone }: { organizationId: string; timezone: string }) {
  const rail = useOptionalWorkspaceRail();
  const filter = rail?.activityFilter ?? null;
  const [limit, setLimit] = useState(20);
  const [result, setResult] = useState<{ key: string; value: ActivityResult } | null>(null);
  const [retry, setRetry] = useState(0);
  const filterKey = JSON.stringify(filter ? { entity: filter.entity, area: filter.area, scope: filter.scope } : null);
  const key = `${filterKey}:${limit}:${retry}`;

  useEffect(() => {
    let active = true;
    const query = JSON.parse(filterKey) as { entity?: { type: string; id: string }; area?: string; scope?: 'customers' } | null;
    void (query ? loadOrganizationActivityAction(organizationId, limit, query) : loadOrganizationActivityAction(organizationId, limit)).then(
      value => { if (active) setResult({ key, value }); },
      () => { if (active) setResult({ key, value: { state: 'unavailable' } }); },
    );
    return () => { active = false; };
  }, [organizationId, limit, filterKey, key]);

  // A result for a different filter or page is never shown as this one's.
  const current = result?.key === key ? result.value : null;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-6 [scrollbar-width:thin]">
      {filter ? (
        <Toolbar variant="outlined" data-activity-filter className="mb-3 flex-nowrap gap-2 py-1.5 text-sm">
          <span className="min-w-0 truncate"><span className="text-muted">Showing </span>{filter.label}</span>
          <Button type="button" tone="ghost" size="small" aria-label={`Clear filter: ${filter.label}`} onClick={() => { setLimit(20); rail?.openActivity(null); }} className="-mr-2 size-8 shrink-0 p-0">
            <X aria-hidden size={16} />
          </Button>
        </Toolbar>
      ) : null}
      {!current ? (
        <p role="status" className="text-sm text-muted">Loading activity...</p>
      ) : current.state === 'unavailable' ? (
        <div role="status" className="space-y-3 text-sm">
          <p>Activity is unavailable.</p>
          <Button tone="secondary" onClick={() => setRetry(value => value + 1)}>Try again</Button>
        </div>
      ) : (
        <>
          <ActivityList compact timeline={current.data.entries} timezone={timezone} emptyMessage={filter ? 'Nothing recorded here yet.' : 'Nothing recorded yet.'} />
          {current.data.more ? (
            <Button tone="secondary" className="mt-3" onClick={() => setLimit(value => Math.min(100, value + 20))}>Load more</Button>
          ) : null}
          {current.data.limited ? <p className="mt-3 text-xs text-muted">Older activity is outside this preview.</p> : null}
        </>
      )}
    </div>
  );
}
