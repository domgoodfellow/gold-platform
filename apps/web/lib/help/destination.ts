import { AREAS, CONFIG_TARGETS, areaAvailable, areaHref, configTarget, configTargetOffered, type ConfigGate } from '@/lib/navigation/workspaces';

/**
 * Where a Help article's Open action goes. An article names a registered destination — an area
 * (`area:calls`) or a settings target (`settings:team`) — never a path, so the address and the
 * gate both come from the navigation registry the routes are built from. A person can read about
 * a feature without being offered a way into it: the action appears only when the same check the
 * sidebar and the page apply lets them in.
 */
export function isHelpDestinationKey(value: string): boolean {
  const [kind, key] = splitKey(value);
  if (kind === 'area') return AREAS.some((area) => area.segment === key);
  if (kind === 'settings') return CONFIG_TARGETS.some((target) => target.key === key);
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
  return null;
}

function splitKey(value: string): [string, string] {
  const at = value.indexOf(':');
  return at < 0 ? ['', ''] : [value.slice(0, at), value.slice(at + 1)];
}
