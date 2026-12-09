import { WORKSPACES, type WorkspaceKey } from '@/lib/navigation/workspaces';
export function calendarWorkspace(value?: string): WorkspaceKey | undefined {
  return WORKSPACES.find(workspace => workspace.key === value)?.key;
}
