import { getPublicDb } from "@/lib/db/public";
import { readPublicAssistantDeployment } from "@/lib/domain/ai/agents";
import { PublicCommunicationWidget } from "./public-widget";

/** The published site's deployment projection supplies public display data only. */
export async function PublicSiteCommunication({ siteId }: { siteId: string }) {
  const { data, error } = await readPublicAssistantDeployment(getPublicDb(), siteId);
  if (error || !data) return null;
  const deployment = data as { displayName?: string; greeting?: string };
  if (!deployment.displayName || !deployment.greeting) return null;
  return <PublicCommunicationWidget siteId={siteId} name={deployment.displayName} greeting={deployment.greeting} />;
}
