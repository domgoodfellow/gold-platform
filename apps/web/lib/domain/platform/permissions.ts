import type { Db } from '@/lib/db/types';
import { DomainError } from '@/lib/domain/errors';

/**
 * What a member of GOLD's staff may reach of the platform — the platform's own vocabulary, exactly
 * as `Capability` is a tenant role's. One person's set lives on their `platform_staff` row; adding a
 * permission means writing the screen, extending `platform_staff_capabilities_known`, and listing it
 * here. Never named after a job title: a salesperson at GOLD is a role in GOLD, and holds none of
 * these unless somebody wrote them onto their row.
 *
 * The scopes are deliberately coarse — one per part of Administration an operator's job is split
 * along — because a permission nobody can explain in a sentence is one nobody will grant correctly.
 * None of them reaches money: prices, subscriptions, supplier costs and margins are GildOps'
 * Finance, opened only by Finance permissions in GildOps' own organization (ADR-057).
 *
 * `platform.developer` is engineering the platform, not operating it (ADR-062): the technical
 * registries of Products, Modules, Features, meters and connectors. It grants no organization
 * administration, provider operation or Finance access, and holding any of those grants none of it.
 */
export const PLATFORM_CAPABILITIES = [
  'platform.organizations',
  'platform.catalogue',
  'platform.providers',
  'platform.health',
  'platform.developer',
] as const;

export type PlatformCapability = (typeof PLATFORM_CAPABILITIES)[number];

export function isPlatformCapability(value: string): value is PlatformCapability {
  return (PLATFORM_CAPABILITIES as readonly string[]).includes(value);
}

export const PLATFORM_CAPABILITY_LABELS: Record<PlatformCapability, string> = {
  'platform.organizations': 'Organizations, provisioning and support',
  'platform.catalogue': 'Plan switch lists and starting templates',
  // ui-copy-allow: Provider account is the canonical Administration record name (workstream 03).
  'platform.providers': 'Provider accounts and bindings',
  'platform.health': 'Health and failures',
  'platform.developer': 'Developer: product, meter and connector registries',
};

/**
 * The caller's own platform permissions, read live from their own `platform_staff` row (the one row
 * `platform_staff_self_select` shows them). Empty for anybody who is not staff — never an error, so
 * a caller can ask before knowing. A live read rather than a claim in the token, so removing a
 * permission takes effect on the next request.
 */
export async function platformPermissions(db: Db): Promise<ReadonlySet<PlatformCapability>> {
  const { data } = await db.auth.getUser();
  if (!data.user) return new Set();

  const { data: row, error } = await db
    .from('platform_staff')
    .select('capabilities')
    .eq('user_id', data.user.id)
    .maybeSingle();

  // A failed read is not an authorization decision. A database that is behind the migration that
  // added `capabilities` answers with an error, and treating that as "no permissions" made the whole
  // Platform section vanish with nothing to say why. No row is a valid empty set; an error is an error.
  if (error) {
    throw new DomainError(
      `Platform permissions could not be read: ${error.message}`,
      'platform.permissions_unreadable',
    );
  }

  return new Set((row?.capabilities ?? []).filter(isPlatformCapability));
}
