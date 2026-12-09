import type { Db } from '@/lib/db/types';

/** The AI receptionist's calling settings, saved against the revision the person edited. */
export function configureVoiceReceptionist(
  db: Db,
  organizationId: string,
  input: { revision: number; deploymentRef: string; enabled: boolean; maxSeconds: number; budgetSeconds: number },
) {
  return db.rpc('configure_voice_receptionist', {
    p_organization_id: organizationId,
    p_revision: input.revision,
    p_deployment_ref: input.deploymentRef,
    p_enabled: input.enabled,
    p_max_seconds: input.maxSeconds,
    p_budget_seconds: input.budgetSeconds,
  });
}
