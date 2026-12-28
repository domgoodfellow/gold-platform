import { Client } from 'pg';
import { operatingOrganizationId } from './operating-organization';
import { designateGildOps } from './plans';
import { loadTestStack, stackValue } from './test-stack';

/**
 * Test stacks bill in the sandbox, as a developer's own deployment does, so a fixture's sandbox
 * subscription counts. Production declares nothing and stays `live` (ADR-079). Runs once before the
 * database files, on a target `loadTestStack` has already proved disposable.
 */
export default async function databaseSetup(): Promise<void> {
  loadTestStack('database tests');
  await declareSandboxBilling();
  await nameOperatingOrganization();
}

/** For a caller that has already proved its target disposable, as the browser setup has. */
export async function declareSandboxBilling(): Promise<void> {
  const pg = new Client({ connectionString: stackValue('SUPABASE_DB_URL') });
  await pg.connect();
  try {
    await pg.query(`insert into public.platform_settings (singleton, billing_environment) values (true, 'sandbox')
      on conflict (singleton) do update set billing_environment = 'sandbox'`);
  } finally {
    await pg.end();
  }
}

/**
 * Every deployment has GildOps' own business, which is what the Plans it sells are priced in. A database
 * rebuilt from its migrations has none, so suites that read those prices passed only after another suite had
 * named one. Named here once when there is none; a suite about the designation still sets it aside itself.
 */
async function nameOperatingOrganization(): Promise<void> {
  const pg = new Client({ connectionString: stackValue('SUPABASE_DB_URL') });
  await pg.connect();
  try {
    if (!(await operatingOrganizationId(pg))) await designateGildOps(pg, 'gildops-test');
  } finally {
    await pg.end();
  }
}
