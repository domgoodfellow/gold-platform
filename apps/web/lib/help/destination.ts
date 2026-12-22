import { AREAS, CONFIG_TARGETS, areaAvailable, areaHref, configTarget, configTargetOffered, type ConfigGate, type WorkspaceKey } from '@/lib/navigation/workspaces';
import { LIBRARY_SECTIONS, libraryHref } from '@/lib/route/library';

/**
 * Where a Help article belongs and where its Open action goes. An article names registered
 * destinations — an area (`area:calls`), a settings or configuration target (`settings:team`) or a
 * Library section (`library:knowledge`) — never a path, so the address and the gate both come from
 * the registries the routes are built from. A person can read about a feature without being offered
 * a way into it: the action appears only when the same check the sidebar and the page apply lets them in.
 */
export function isHelpDestinationKey(value: string): boolean {
  const [kind, key] = splitKey(value);
  if (kind === 'area') return AREAS.some((area) => area.segment === key);
  if (kind === 'settings') return CONFIG_TARGETS.some((target) => target.key === key);
  if (kind === 'library') return LIBRARY_SECTIONS.some((section) => section.key === key);
  return false;
}

export function helpDestinationHref(organizationId: string, value: string, gate: ConfigGate): string | null {
  const [kind, key] = splitKey(value);
  if (kind === 'area' && AREAS.some((area) => area.segment === key)) {
    return areaAvailable(key, { enabled: gate.enabledModules, ...gate }) ? areaHref(organizationId, key) : null;
  }
  if (kind === 'settings' && CONFIG_TARGETS.some((target) => target.key === key)) {
    const target = configTarget(key);
    return configTargetOffered(target, gate) ? `/organizations/${organizationId}/${target.path}` : null;
  }
  // Library's sections share Library's own gate, as its popover does; each section page refuses what its reader may not see.
  const section = kind === 'library' ? LIBRARY_SECTIONS.find((candidate) => candidate.key === key) : undefined;
  if (section) return areaAvailable('library', { enabled: gate.enabledModules, ...gate }) ? libraryHref(organizationId, section.key) : null;
  return null;
}

/** The workspace a destination key belongs to, from the same registries; none for Library and organization-wide Settings. */
export function helpDestinationWorkspace(value: string): WorkspaceKey | undefined {
  const [kind, key] = splitKey(value);
  if (kind === 'area') return AREAS.find((area) => area.segment === key)?.workspace;
  if (kind === 'settings') return CONFIG_TARGETS.find((target) => target.key === key)?.workspace;
  return undefined;
}

function splitKey(value: string): [string, string] {
  const at = value.indexOf(':');
  return at < 0 ? ['', ''] : [value.slice(0, at), value.slice(at + 1)];
}
