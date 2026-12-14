import type { ConfigGate } from '@/lib/navigation/workspaces';

export type SectionAccess = 'open' | 'restricted' | 'none';

/**
 * Whether a Library section is open to this person, closed to them by their role, or has nothing
 * for anyone in this business. Restricted is about the viewer, not the data (docs/ui-system.md →
 * empty states): it is said only when the same check passes once the person's permissions are set
 * aside, so a business without the feature still reads as empty rather than as a locked door.
 */
export function sectionAccess(offered: (gate: ConfigGate) => boolean, gate: ConfigGate): SectionAccess {
  if (offered(gate)) return 'open';
  return offered({ ...gate, capabilities: undefined }) ? 'restricted' : 'none';
}
