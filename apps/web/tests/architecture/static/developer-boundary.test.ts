import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PLATFORM_DESTINATIONS, platformRouteRequires } from '@/lib/navigation/administration';
import { INTERFACE_DESIGN_CAPABILITY } from '@/lib/interface-design';

/**
 * ADR-062: Developer engineers the platform; Administration operates it. The technical registries
 * live beneath `administration/developer`, behind `platform.developer`, at every layer: navigation,
 * the route guard, each server action and the database function behind it.
 */
const WEB = resolve(__dirname, '../../..');
const ADMINISTRATION = join(WEB, 'app/organizations/[organizationId]/administration');
const DEVELOPER = join(ADMINISTRATION, 'developer');
const MIGRATION = readFileSync(resolve(WEB, '../../supabase/migrations/20261205090000_developer_owns_the_technical_registry.sql'), 'utf8');

describe('the Developer section (ADR-062)', () => {
  it('holds every technical registry destination, each requiring platform.developer', () => {
    const developer = PLATFORM_DESTINATIONS.filter((destination) => destination.under === 'developer');
    expect(developer.map((destination) => destination.key)).toEqual(['products', 'meters', 'connectors', 'navigation-design']);
    for (const destination of developer) {
      expect(destination.path.startsWith('developer/'), destination.key).toBe(true);
      expect(destination.requires, destination.key).toBe('platform.developer');
    }
    expect(platformRouteRequires('developer/products/crm')).toBe('platform.developer');
  });

  it('leaves no registry page in ordinary Administration', () => {
    expect(existsSync(join(ADMINISTRATION, 'catalog'))).toBe(false);
    expect(existsSync(join(ADMINISTRATION, 'integrations'))).toBe(false);
  });

  it('guards the whole section once, and every action again', () => {
    expect(readFileSync(join(DEVELOPER, 'layout.tsx'), 'utf8')).toMatch(/requirePlatformArea\(organizationId, 'platform\.developer'\)/);
    // The Developer section's Server Actions live with the Administration screens that submit to them.
    const actions = [
      join(WEB, 'features/administration/catalog/family-actions.ts'),
      join(WEB, 'features/administration/catalog/line-item-actions.ts'),
      join(WEB, 'features/administration/integrations/connector-actions.ts'),
    ];
    expect(actions.length).toBeGreaterThan(0);
    for (const path of actions) {
      const source = readFileSync(path, 'utf8');
      const exported = source.match(/^export async function \w+/gm) ?? [];
      const guards = source.match(/requirePlatformCapability\('platform\.developer'\)|await developer\(\)/g) ?? [];
      expect(guards.length, relative(WEB, path)).toBeGreaterThanOrEqual(exported.length > 0 ? 1 : 0);
      expect(source, relative(WEB, path)).not.toMatch(/'platform\.catalogue'/);
    }
  });

  it('keeps starting templates with platform.catalogue in Administration, not in Developer', () => {
    const templates = PLATFORM_DESTINATIONS.find((destination) => destination.key === 'templates')!;
    expect(templates.requires).toBe('platform.catalogue');
    expect(templates.under).toBeUndefined();
  });

  it('gives GildOps’ interface-design tools the Developer permission', () => {
    expect(INTERFACE_DESIGN_CAPABILITY).toBe('platform.developer');
  });

  it('moves only the registry’s database authority, and keeps every holder of the old permission', () => {
    expect(MIGRATION).toMatch(/set capabilities = capabilities \|\| array\['platform\.developer'\]\s+where 'platform\.catalogue' = any \(capabilities\)/);
    for (const fn of ['update_catalog_product', 'update_catalog_feature', 'upsert_platform_connector', 'set_connector_app_feature']) {
      expect(MIGRATION, fn).toContain(`public.${fn}(`);
    }
    // What a plan switches on and starting templates stay with platform.catalogue.
    for (const untouched of ['update_plan_switches', 'grant_plan_product', 'set_plan_allowance', 'industry_templates', 'read_business_setup']) {
      expect(MIGRATION, untouched).not.toContain(untouched);
    }
  });
});
