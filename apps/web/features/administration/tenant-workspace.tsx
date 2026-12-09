'use client';

import { usePathname } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { ButtonLink } from '@/components/controls/button';
import { ViewNav } from '@/components/navigation/view-nav';
import { Hint } from '@/components/controls/inputs';
import { PageHeader } from '@/components/headers/page-header';
import { platformOrganizationViewsFor, platformAncestry, platformHref } from '@/lib/navigation/administration';
import type { PlatformCapability } from '@/lib/domain/platform/permissions';

/**
 * Administration's view OF a provisioned business — never that business's own shell. It is
 * identified by its stable id; the slug is its human-readable address and may change.
 * `canOpenBusiness` is the one door between the two: true only when this caller's own
 * `listMyOrganizations()` already includes the business (real membership, not staff authority
 * standing in for one), so "Open business" never fabricates a tenant capability (ADR-003).
 * Computed once, on the overview page, since a membership fact doesn't change per tab.
 */
export function TenantWorkspaceHeader({
  goldId,
  id,
  slug,
  name,
  currency,
  canOpenBusiness,
  actions,
  permissions,
}: {
  /** GildOps' own organization — the context these pages are drawn in, not the business being viewed. */
  goldId: string;
  id: string;
  slug?: string | null;
  name: string;
  currency: string;
  canOpenBusiness?: boolean;
  /** Further page actions for this organization, such as saving it as a template. */
  actions?: React.ReactNode;
  permissions: ReadonlySet<PlatformCapability>;
}) {
  const pathname = usePathname();
  const base = platformHref(goldId, `organizations/${id}`);

  return (
    <>
      <PageHeader
        title={name}
        crumbs={[...platformAncestry(goldId, 'organizations'), { label: 'Organizations', ...(permissions.has('platform.organizations') ? { href: platformHref(goldId, 'organizations') } : {}) }]}
        actions={
          canOpenBusiness || actions ? (
            <>
              {actions}
              {canOpenBusiness ? (
                <ButtonLink href={`/organizations/${id}`} tone="secondary" size="small" className="gap-1.5">
                  Open business
                  <ArrowUpRight aria-hidden size={14} />
                </ButtonLink>
              ) : null}
            </>
          ) : null
        }
      />
      <Hint className="block">
        ID {id}{slug ? ` · ${slug}` : ''} · {currency || 'No currency set'}
      </Hint>
      <ViewNav label="Business" variant="line" views={platformOrganizationViewsFor(permissions).map(({key, label, suffix}) => ({
        key, label, href: `${base}${suffix}`, current: pathname === `${base}${suffix}`,
      }))} />
    </>
  );
}
