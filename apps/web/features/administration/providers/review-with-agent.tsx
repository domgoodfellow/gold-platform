'use client';

import { Bot } from 'lucide-react';
import { Button } from '@/components/controls/button';
import { useWorkspaceRail } from '@/components/panels/workspace-right-rail';

/** Only record pointers enter the existing rail; tools independently authorize every read. */
export function ReviewWithAgent({ accountId, operationId }: { accountId: string; operationId?: string }) {
  const { launchAgent } = useWorkspaceRail();
  return <Button tone="secondary" size="small" onClick={() => launchAgent(
    `Review account ${accountId}${operationId ? ` using recorded operation ${operationId}` : ''}. Inspect current status and retained findings, explain blockers, and recommend the next authorized action. Do not reveal credentials or change infrastructure.`,
  )}><Bot size={16} />Review with Agent</Button>;
}
