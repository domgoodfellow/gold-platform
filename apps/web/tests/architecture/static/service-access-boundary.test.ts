import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Commercial service access is enforced where a request is decided — every page and every
 * server action inside a business — never by what the sidebar shows. A page is already held to
 * `requireOrganization` by `organization-page-guard.test.ts`; that guard now includes the
 * service question. What nothing held until now was the *actions*: they take an organization id
 * from a form field and used to rely on RLS alone, which knows nothing about a subscription.
 *
 * And the way round: `requireOrganizationForBillingRecovery` is the one door past the service
 * question, so its users are a closed list, not a convenience any page may reach for.
 */

const WEB = fileURLToPath(new URL('../../..', import.meta.url));
const ORGANIZATION = join(WEB, 'app/organizations/[organizationId]');
const rel = (path: string) => relative(WEB, path).split(sep).join('/');

function walk(dir: string, match: (name: string) => boolean): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return walk(full, match);
    return match(entry.name) ? [full] : [];
  });
}

// Actions reachable from inside a business, each named. `features/settings/plan-actions.ts` is the
// recovery surface. Administration is not "inside a business": its actions are staff writes through
// narrow `security definer` doors that check `platform_staff` themselves, and it stays reachable
// while GildOps' own service access is locked (`requirePlatformScope`, below), so a business's
// service access is not a question they ask. Customer, sign-in and personal-account actions are
// outside a business too. Files whose actions reach the guard through a local helper (`context()`,
// `authorize()`) are not listed, because this source scan cannot see through the helper.
const RECOVERY_ACTIONS = ['features/settings/plan-actions.ts'];
const actionFiles = [
  'features/assets/actions.ts',
  'features/assets/asset-detail-actions.ts',
  'features/automations/actions.ts',
  'features/calendar/actions.ts',
  'features/communications/email/actions.ts',
  'features/communications/inbox/actions.ts',
  'features/communications/messaging-actions.ts',
  'features/communications/numbers/actions.ts',
  'features/communications/voice/actions.ts',
  'features/crm/customers/contact-actions.ts',
  'features/crm/customers/contact-record-actions.ts',
  'features/crm/follow-ups/actions.ts',
  'features/crm/opportunities/actions.ts',
  'features/crm/sales/stage-actions.ts',
  'features/custom-fields/configuration/actions.ts',
  'features/domains/actions.ts',
  'features/finance/actions.ts',
  'features/finance/costs/actions.ts',
  'features/finance/economics/actions.ts',
  'features/finance/subscriptions/actions.ts',
  'features/help/contact-support-actions.ts',
  'features/integrations/connections/actions.ts',
  'features/integrations/imports/actions.ts',
  'features/integrations/imports/run-actions.ts',
  'features/library/files/actions.ts',
  'features/locations/actions.ts',
  'features/locations/location-detail-actions.ts',
  'features/marketing/actions.ts',
  'features/resources/actions.ts',
  'features/scheduling/configuration/actions.ts',
  'features/secrets/actions.ts',
  'features/settings/organization-actions.ts',
  'features/settings/plan-actions.ts',
  'features/setup/actions.ts',
  'features/studio/forms/actions.ts',
  'features/studio/interface/navigation-actions.ts',
  'features/studio/portal/actions.ts',
  'features/studio/website/actions.ts',
  'features/support/actions.ts',
  'features/team/actions.ts',
  'features/work/actions.ts',
  'features/work/work-item-actions.ts',
  'features/agent/actions.ts',
  'features/work/configuration/actions.ts',
];

// The billing-recovery guard's complete list of users.
const RECOVERY_USERS = [
  'features/shell/organization-shell.tsx',
  'app/organizations/[organizationId]/settings/plan/page.tsx',
  'features/settings/plan-actions.ts',
  'app/organizations/[organizationId]/settings/plan/locked/page.tsx',
  'lib/route/organization.ts',
  // Administration stays reachable while GildOps' own service access is locked, exactly as the
  // shell drawing it does; `requirePlatformScope` is where that is decided, once.
  'lib/route/platform.ts',
];

// `requireOrganization` is the guard. The wrappers in `lib/route/workspace-configuration.ts` are the
// same guard plus a gate for one area or configuration target; the test below holds each of them to
// reaching `requireOrganization`, so an action that calls one is guarded and cannot stop being so.
const GUARD_WRAPPERS = ['loadConfigurationContext', 'requireWorkspaceConfiguration', 'requireConfigurationTarget', 'requireOperatingArea'];
const GUARD = new RegExp(`\\b(requireOrganization(ForBillingRecovery)?|${GUARD_WRAPPERS.join('|')})\\(`);

describe('service access is enforced by every server action inside a business', () => {
  it('finds the action files, so the rule is not passing over an empty tree', () => {
    expect(actionFiles.length).toBeGreaterThan(20);
  });

  it('counts a wrapper as a guard only because it reaches requireOrganization itself', () => {
    const source = readFileSync(join(WEB, 'lib/route/workspace-configuration.ts'), 'utf8');
    const loader = source.slice(source.indexOf('export const loadConfigurationContext'), source.indexOf('export async function requireWorkspaceConfiguration'));
    expect(loader).toMatch(/await requireOrganization\(organizationId\)/);
    for (const wrapper of GUARD_WRAPPERS.slice(1)) {
      const body = source.split(`export async function ${wrapper}(`)[1]?.split(/^export /m)[0] ?? '';
      expect(body, wrapper).toMatch(/await loadConfigurationContext\(organizationId\)/);
    }
  });

  it('calls a guard in every exported action before anything else can decide', () => {
    const unguarded: string[] = [];
    for (const file of actionFiles) {
      const source = readFileSync(join(WEB, file), 'utf8');
      // Everything after the first `export async function` splits into one chunk per action.
      const chunks = source.split(/^export async function /m).slice(1);
      for (const chunk of chunks) {
        const name = chunk.split('(')[0];
        if (!GUARD.test(chunk)) unguarded.push(`${file}: ${name}`);
      }
    }
    expect(unguarded).toEqual([]);
  });

  it('calls a guard in every route handler inside a business', () => {
    const handlers = walk(ORGANIZATION, (name) => name === 'route.ts').map(rel);
    expect(handlers.length).toBeGreaterThan(3);
    const unguarded = handlers.filter((file) => !GUARD.test(readFileSync(join(WEB, file), 'utf8')));
    expect(unguarded).toEqual([]);
  });

  it('lets only the recovery actions use the recovery guard', () => {
    const wrong = actionFiles.filter((file) => {
      const source = readFileSync(join(WEB, file), 'utf8');
      return source.includes('requireOrganizationForBillingRecovery') && !RECOVERY_ACTIONS.includes(file);
    });
    expect(wrong).toEqual([]);
  });
});

describe('the billing-recovery guard has a closed list of users', () => {
  it('appears nowhere else in app/, features/ or lib/', () => {
    const files = ['app', 'features', 'lib']
      .flatMap((dir) => walk(join(WEB, dir), (name) => /\.tsx?$/.test(name)))
      .map(rel)
      .filter((file) => readFileSync(join(WEB, file), 'utf8').includes('requireOrganizationForBillingRecovery'));
    expect(files.sort()).toEqual([...RECOVERY_USERS].sort());
  });

  it('is not used by any operational page', () => {
    const operational = walk(ORGANIZATION, (name) => name === 'page.tsx')
      .map(rel)
      .filter((file) => !RECOVERY_USERS.includes(file))
      .filter((file) => readFileSync(join(WEB, file), 'utf8').includes('requireOrganizationForBillingRecovery'));
    expect(operational).toEqual([]);
  });
});
