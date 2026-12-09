import type { Database, Db } from '@/lib/db/types';
import { DomainError, fromDatabaseError } from '@/lib/domain/errors';

export type ClientTenantRelationship = Omit<Database['public']['Functions']['client_tenant_summaries']['Returns'][number], 'ended_at'> & { ended_at: string | null };

export async function getClientTenantRelationships(db: Db, organizationId: string, customerId: string): Promise<ClientTenantRelationship[]> {
  const { data, error } = await db.rpc('client_tenant_summaries', { p_organization_id: organizationId, p_customer_id: customerId });
  if (error) throw fromDatabaseError(error, 'client_tenant.read_failed');
  return data ?? [];
}

export async function listExistingTenantOptions(db: Db, organizationId: string, customerId: string, search = '') {
  const { data, error } = await db.rpc('existing_client_tenant_options', { p_organization_id: organizationId, p_customer_id: customerId, p_search: search });
  if (error) throw new DomainError('Organization search could not be loaded.', 'client_tenant.search_failed');
  return data ?? [];
}

export async function linkExistingTenant(db: Db, input: { organizationId: string; customerId: string; tenantId: string; authorityBasis: string }): Promise<string> {
  const { data, error } = await db.rpc('link_existing_client_tenant', { p_organization_id: input.organizationId, p_customer_id: input.customerId, p_tenant_id: input.tenantId, p_authority_basis: input.authorityBasis });
  if (error) throw new DomainError(error.code === '23505' ? 'This customer already has an active relationship with that organization.' : error.message, 'client_tenant.link_failed');
  return data;
}

export async function endClientTenantRelationship(db: Db, organizationId: string, relationshipId: string): Promise<void> {
  const { error } = await db.rpc('end_client_tenant_relationship', { p_organization_id: organizationId, p_relationship_id: relationshipId });
  if (error) throw fromDatabaseError(error, 'client_tenant.end_failed');
}

/**
 * The customer in a seller's CRM whose business is `tenantId`, through an active client–tenant
 * relationship (ADR-057, decision 5). Null when none links them; never guessed from a name.
 */
export async function customerForTenant(db: Db, input: { organizationId: string; tenantId: string }): Promise<string | null> {
  const { data, error } = await db
    .from('client_tenant_relationships')
    .select('customer_id')
    .eq('organization_id', input.organizationId)
    .eq('tenant_organization_id', input.tenantId)
    .is('ended_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw fromDatabaseError(error, 'client_tenants.customer_failed');
  return data?.customer_id ?? null;
}


/** One client-tenant relationship's status. */
export function readRelationshipStatus(db: Db, organizationId: string, relationshipId: string) {
  return db.from('client_tenant_relationships').select('status').eq('organization_id', organizationId).eq('id', relationshipId).maybeSingle();
}

/** The relationship, only when it belongs to this customer. */
export function findCustomerRelationship(db: Db, organizationId: string, customerId: string, relationshipId: string) {
  return db.from('client_tenant_relationships').select('id').eq('organization_id', organizationId).eq('customer_id', customerId).eq('id', relationshipId).maybeSingle();
}
