'use server';
import { revalidatePath } from 'next/cache';
import { configureVoiceReceptionist } from '@/lib/domain/reception/receptionist';
import { requireOrganization } from '@/lib/route/organization';

export async function configureReceptionist(organizationId: string, input: {revision:number; deploymentRef:string; enabled:boolean; maxSeconds:number; budgetSeconds:number}) {
  const {db}=await requireOrganization(organizationId);
  const {error}=await configureVoiceReceptionist(db, organizationId, input);
  if(error)return {error:error.message};
  revalidatePath(`/organizations/${organizationId}/comms/configuration/calling`);
  return {error:null};
}
