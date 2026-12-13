import { areaAvailable, areaHref, configTarget, configTargetOffered, workspaceLabel, type ConfigGate, type WorkspaceKey } from '@/lib/navigation/workspaces';

export type TemplateOwner = { key: string; label: string; owner: string; href: string };

/**
 * Every kind of template a business keeps, with the workspace that owns it. Each stays a typed
 * template in its owner (`docs/domain-model.md` → Template: no universal Template entity); Library
 * only points to them. Starting templates are GildOps' own, kept in Administration, and are not
 * listed here.
 */
const OWNERS: { key: string; label: string; workspace: WorkspaceKey; href: (organizationId: string, gate: ConfigGate) => string | null }[] = [
  { key: 'message-templates', label: 'Message templates', workspace: 'automations', href: (id, gate) => area(id, 'automation-messages', gate) },
  { key: 'studio-templates', label: 'Website, page, section and form templates', workspace: 'studio', href: (id, gate) => area(id, 'studio-templates', gate) },
  { key: 'checklist-steps', label: 'Checklist steps by work type', workspace: 'field', href: (id, gate) => target(id, 'work-configuration', gate) },
];

function area(organizationId: string, segment: string, gate: ConfigGate): string | null {
  return areaAvailable(segment, { enabled: gate.enabledModules, ...gate }) ? areaHref(organizationId, segment) : null;
}

function target(organizationId: string, key: string, gate: ConfigGate): string | null {
  const found = configTarget(key);
  return configTargetOffered(found, gate) ? `/organizations/${organizationId}/${found.path}` : null;
}

/** The template owners this person may open, under the same checks as the sidebar and each page. */
export function templateOwners(organizationId: string, gate: ConfigGate): TemplateOwner[] {
  return OWNERS.flatMap((entry) => {
    const href = entry.href(organizationId, gate);
    return href ? [{ key: entry.key, label: entry.label, owner: workspaceLabel(entry.workspace), href }] : [];
  });
}
