import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { config as loadEnv } from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { test, expect, type Page } from '@playwright/test';
import { createResource } from '../../lib/domain/resources/resources';
import { createWorkItemStatus } from '../../lib/domain/work-items/statuses';
import { createWorkItemType, setTypeBookable } from '../../lib/domain/work-items/types';
import { setModuleEnabled } from '../../lib/domain/tenancy/modules';
import { getOrganization, updateOrganization } from '../../lib/domain/tenancy/organizations';
import { setResourceWorkingHours } from '../../lib/domain/scheduling/resource-availability';
import { bookingEmbedSnippet } from '../../lib/domain/booking/embed';
import { foundBusiness } from '../support/founding';
import { recordFixtureTerm } from '../support/plans';
import { createFixtureAccount } from './fixture-account';

/**
 * Booking for a business whose website lives elsewhere, in a real browser:
 *
 * - **The embed.** A page on another site (served here from 127.0.0.1, a different site from the
 *   app's localhost; a public test origin would be refused loopback access by Chrome) pastes the
 *   embed code Settings hands out. The loader frames the booking page, a visitor books inside the
 *   frame and is told so in place, and the booking exists for the business.
 * - **A booking domain.** A verified hostname connected to the booking page opens it at `/`.
 *
 * Its own business, founded for this file. `E2E_SHOTS=<dir>` writes screenshots for a reviewer.
 */

loadEnv({ path: path.join(__dirname, '..', '..', '..', '..', '.env.test') });
const STRANGER = { storageState: { cookies: [], origins: [] } };
const SHOTS = process.env.E2E_SHOTS ?? '';
const SUPABASE_URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
const ANON = process.env.SUPABASE_ANON_KEY ?? '';
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const CONNECTION = process.env.SUPABASE_DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

test.use(STRANGER);
test.describe.configure({ mode: 'serial' });

let pg: Client;
let owner: SupabaseClient;
let organizationId: string;
let slug: string;
let friend: http.Server;
let friendUrl = '';
let friendPage = '';

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
};

test.beforeAll(async () => {
  pg = new Client({ connectionString: CONNECTION });
  await pg.connect();

  const admin = createClient(SUPABASE_URL, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } });
  const email = `embed-${randomUUID().slice(0, 8)}@example.test`;
  const password = `pw-${randomUUID()}`;
  const created = await createFixtureAccount(admin, { email, password, email_confirm: true });
  if (created.error) throw created.error;
  owner = createClient(SUPABASE_URL, ANON, { auth: { autoRefreshToken: false, persistSession: false } });
  const signIn = await owner.auth.signInWithPassword({ email, password });
  if (signIn.error) throw signIn.error;

  organizationId = (await foundBusiness({ ownerEmail: email, name: 'Embed Plumbing', displayName: 'Founder', timezone: 'UTC', currency: 'EUR' })) as string;
  const o = owner as never;
  const typeId = await createWorkItemType(o, { organizationId, name: 'Boiler service', schedulable: true });
  const bookedId = await createWorkItemStatus(o, { organizationId, typeId, name: 'Booked' });
  const plumber = await createResource(o, { organizationId, name: 'Robin', resourceClass: 'person', capabilityIds: [] });
  await setResourceWorkingHours(o, { resourceId: plumber, periods: [1, 2, 3, 4, 5, 6, 7].map((dayOfWeek) => ({ dayOfWeek, opensAt: '08:00', closesAt: '18:00' })) });

  const org = await getOrganization(o, organizationId);
  slug = `embed-${randomUUID().slice(0, 8)}`;
  await updateOrganization(o, { id: organizationId, name: org!.name, timezone: 'UTC', currency: 'EUR', bufferMinutes: 0, slug });
  await setModuleEnabled(o, { organizationId, key: 'booking', enabled: true });
  await recordFixtureTerm({
    organizationId, productKey: 'module:booking', periodStart: new Date().toISOString().slice(0, 10), periodEnd: '9999-12-31', priceMinor: 0,
    note: 'E2E fixture: booking switched on and paid for.',
  });
  await setTypeBookable(o, { id: typeId, statusId: bookedId, durationMinutes: 60 });

  friend = http.createServer((_, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(friendPage);
  });
  await new Promise<void>((resolve) => friend.listen(0, '127.0.0.1', resolve));
  friendUrl = `http://127.0.0.1:${(friend.address() as { port: number }).port}/`;
});

test.afterAll(async () => {
  await new Promise((resolve) => friend?.close(resolve));
  await pg?.end();
});

test('books inside an embed on another site, confirmed in place', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  friendPage = `<!doctype html><html><body style="font-family:sans-serif;margin:24px"><h1>Friend's Plumbing</h1><p>Book a visit:</p>${bookingEmbedSnippet(origin, slug)}</body></html>`;
  await page.setViewportSize({ width: 1024, height: 900 });
  await page.goto(friendUrl);

  const frameElement = page.locator('iframe[title="Booking"]');
  await expect(frameElement).toHaveAttribute('src', `${origin}/embed/book/${slug}`);
  const frame = page.frameLocator('iframe[title="Booking"]');
  await expect(frame.getByText('Times shown are in UTC')).toBeVisible();
  // The business's own header is the host site's to draw, not the embed's.
  await expect(frame.getByRole('banner')).toHaveCount(0);

  // Tomorrow, so the day always has free times whatever the hour the suite runs.
  await frame.getByRole('link', { name: 'Next day' }).click();
  // Tomorrow has a day before it. Until that shows, the times on screen are still today's.
  await expect(frame.getByRole('link', { name: 'Previous day' })).toBeVisible();
  const offered = frame.locator('section').filter({ has: frame.getByRole('heading', { name: 'Boiler service' }) });
  await offered.getByRole('button', { name: /^\d{1,2}:\d{2}$/ }).first().click();
  await frame.getByPlaceholder('Your name').fill('Ariane');
  await frame.getByPlaceholder('Email').fill(`ariane-${randomUUID().slice(0, 6)}@example.test`);
  await frame.getByRole('button', { name: /^Book / }).click();

  await expect(frame.getByRole('status')).toContainText('Booked');
  await expect(frame.getByRole('status')).toContainText('Boiler service');
  // The frame was sized to what it shows, and the visitor never left the host page.
  expect((await frameElement.boundingBox())!.height).toBeGreaterThan(120);
  expect(page.url()).toBe(friendUrl);
  await shot(page, 'booking-embed-confirmed');

  const { rows } = await pg.query(
    `select count(*)::int as n from public.work_items where organization_id = $1 and lower(scheduled_during)::date = $2::date`,
    [organizationId, tomorrow()],
  );
  expect(rows[0].n).toBe(1);
});

test('a verified booking domain opens the booking page at its root', async ({ baseURL }) => {
  const hostname = `book-${randomUUID().slice(0, 8)}.example.test`;
  const { data: domainId, error } = await owner.rpc('begin_custom_domain_connection', { p_organization_id: organizationId, p_hostname: hostname, p_surface: 'booking' });
  expect(error).toBeNull();
  // What the hosting provider would report, recorded by the one role allowed to.
  await pg.query('begin');
  await pg.query('set local role provider_operator');
  await pg.query(`select public.record_custom_domain_registration($1, $2, 'satisfied', '[]'::jsonb, null, null)`, [organizationId, domainId]);
  await pg.query(`select public.set_custom_domain_verification($1, $2, 'verified', 'satisfied', 'issued', null, null, null)`, [organizationId, domainId]);
  await pg.query('commit');

  // A browser cannot be told to send another Host; a plain request can.
  const server = new URL(baseURL!);
  const answer = await new Promise<{ status: number; location: string | undefined }>((resolve, reject) => {
    const request = http.request({ host: server.hostname, port: server.port, path: '/', headers: { host: hostname } }, (response) => {
      response.resume();
      resolve({ status: response.statusCode ?? 0, location: response.headers.location });
    });
    request.on('error', reject);
    request.end();
  });
  expect([302, 303, 307, 308]).toContain(answer.status);
  expect(answer.location).toMatch(new RegExp(`/book/${slug}$`));
});
