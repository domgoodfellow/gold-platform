"use server";
import { revalidatePath } from "next/cache";
import { handleWebsiteThread } from "@/lib/domain/reception/website-conversations";
import { requireOrganization } from "@/lib/route/organization";
export async function handleWebsiteConversation(
  organizationId: string,
  threadId: string,
  action: string,
  body = "",
) {
  const { db } = await requireOrganization(organizationId);
  const { error } = await handleWebsiteThread(db, organizationId, threadId, action, body);
  revalidatePath(`/organizations/${organizationId}/comms/inbox/website`);
  return { error: error?.message };
}
