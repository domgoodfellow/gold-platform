import type { Db } from '@/lib/db/types';
import { getClientTenantRelationships } from '@/lib/domain/customers/client-tenants';
import { listMyOrganizations } from '@/lib/domain/tenancy/organizations';

/**
 * The accounts a client's website can be handed over to: the caller's others where they may edit
 * the website, with the ones the contact's record links to that customer first. The database checks
 * both accounts again (`hand_over_client_website`).
 */
export async function handOverAccounts(db: Db, organizationId: string, customerId: string): Promise<{ id: string; name: string; theirs: boolean }[]> {
  const [organizations, relationships] = await Promise.all([listMyOrganizations(db), getClientTenantRelationships(db, organizationId, customerId)]);
  const theirs = new Set(relationships.filter((entry) => entry.status === 'active').map((entry) => entry.tenant_organization_id));
  return organizations
    .filter((entry) => entry.id !== organizationId && (entry.capabilities.includes('organization.manage') || entry.capabilities.includes('website.edit')))
    .map((entry) => ({ id: entry.id, name: entry.name, theirs: theirs.has(entry.id) }))
    .sort((a, b) => Number(b.theirs) - Number(a.theirs) || a.name.localeCompare(b.name));
}
