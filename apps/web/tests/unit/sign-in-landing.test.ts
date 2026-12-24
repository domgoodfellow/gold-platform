import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Where every sign-in lands, driven through the real Google callback, the real password action and
 * the real `/organizations` page, with only the session, the database reads and Next's cookie and
 * redirect plumbing replaced. The production incident this guards: a plan cookie written by a
 * prefetch of Pricing's Start link sent an existing administrator to found a new business.
 */

const jar = vi.hoisted(() => new Map<string, string>());
const edges = vi.hoisted(() => ({
  organizations: vi.fn(),
  operating: vi.fn(),
  createOrganization: vi.fn(),
  signIn: vi.fn(),
  exchange: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    has: (name: string) => jar.has(name),
    set: (name: string, value: string) => { jar.set(name, value); },
    delete: (name: string) => { jar.delete(name); },
  }),
}));
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`); } }));
vi.mock('@/lib/db/server', () => ({
  getDb: async () => ({
    auth: {
      exchangeCodeForSession: edges.exchange,
      getUser: async () => ({ data: { user: { id: 'person', email: 'person@example.test' } }, error: null }),
    },
    rpc: edges.rpc,
  }),
}));
vi.mock('@/lib/domain/identity/credentials', () => ({ signInWithPassword: edges.signIn, signOut: vi.fn() }));
vi.mock('@/lib/domain/tenancy/organizations', () => ({ listMyOrganizations: edges.organizations, createOrganization: edges.createOrganization }));
vi.mock('@/lib/domain/platform/operating-organization', () => ({ callerOperatingOrganization: edges.operating }));
vi.mock('@/lib/domain/configuration/proposals', () => ({ currentConfigurationProposal: async () => null, awaitsFirstReview: () => false }));
vi.mock('@/lib/domain/public-site/cached', () => ({ getPublishedGoldHomepage: async () => null }));
vi.mock('@/lib/db/public', () => ({ getPublicDb: vi.fn() }));
vi.mock('@/features/appearance/account-appearance', () => ({ AccountAppearance: ({ children }: { children: unknown }) => children }));

const { GET: googleCallback } = await import('@/app/auth/callback/route');
const { GET: start } = await import('@/app/start/route');
const { logInAction } = await import('@/features/sign-in/login-actions');
const { createBusinessAction } = await import('@/features/tenancy/create-business-actions');
const { default: OrganizationsPage } = await import('@/app/organizations/page');
const { clearRetiredCookies, RETIRED_COOKIES } = await import('@/lib/route/retired-cookies');

const STALE_PLAN = ['gold.chosen-plan', 'operate'] as const;
const GOLD = { id: '00000000-0000-4000-8000-000000000001', operationalState: 'live' as const };
const CUSTOMER = { id: '00000000-0000-4000-8000-000000000002', operationalState: 'live' as const };
const SETUP = { id: '00000000-0000-4000-8000-000000000003', operationalState: 'setup' as const };
const home = (id: string) => `/organizations/${id}/home`;

async function google(): Promise<string | null> {
  return (await googleCallback(new NextRequest('http://localhost/auth/callback?code=abc'))).headers.get('location');
}

async function password(form: Record<string, string> = {}): Promise<string> {
  const data = new FormData();
  data.set('email', 'person@example.test');
  data.set('password', 'secret');
  for (const [key, value] of Object.entries(form)) data.set(key, value);
  try {
    await logInAction({ error: null } as never, data);
  } catch (error) {
    const match = /^redirect:(.+)$/.exec((error as Error).message);
    if (match) return match[1];
    throw error;
  }
  throw new Error('The password sign-in did not redirect.');
}

beforeEach(() => {
  jar.clear();
  vi.clearAllMocks();
  edges.exchange.mockResolvedValue({ error: null });
  edges.signIn.mockResolvedValue(undefined);
  edges.operating.mockResolvedValue(null);
  edges.organizations.mockResolvedValue([]);
});

describe('a stale plan cookie never outranks a membership', () => {
  it('lands an administrator with two memberships in the operating organization, by Google and by password', async () => {
    edges.organizations.mockResolvedValue([CUSTOMER, GOLD]);
    edges.operating.mockResolvedValue({ id: GOLD.id });
    jar.set(...STALE_PLAN);
    expect(await google()).toBe(home(GOLD.id));
    jar.set(...STALE_PLAN);
    expect(await password()).toBe(home(GOLD.id));
  });

  it('lands an existing business owner in their business', async () => {
    edges.organizations.mockResolvedValue([CUSTOMER]);
    jar.set(...STALE_PLAN);
    expect(await google()).toBe(home(CUSTOMER.id));
    expect(await password()).toBe(home(CUSTOMER.id));
  });

  it('lands somebody with several memberships in the business last worked in', async () => {
    edges.organizations.mockResolvedValue([CUSTOMER, SETUP]);
    jar.set(...STALE_PLAN);
    jar.set('gold.last-organization', SETUP.id);
    expect(await google()).toBe(home(SETUP.id));
    expect(await password()).toBe(home(SETUP.id));
  });

  it('sends a new account with no business to the welcome page, with or without the cookie', async () => {
    expect(await google()).toBe('/organizations');
    jar.set(...STALE_PLAN);
    expect(await password()).toBe('/organizations');
  });

  it('still opens a valid invitation first, and an authorized return address before the default', async () => {
    edges.organizations.mockResolvedValue([CUSTOMER]);
    const token = 'a'.repeat(64);
    jar.set(...STALE_PLAN);
    jar.set('gold.pending-invite', token);
    expect(await password()).toBe(`/organizations/accept-invite/${token}`);
    expect(jar.has('gold.pending-invite')).toBe(false);

    expect(await password({ next: `/organizations/${CUSTOMER.id}/work` })).toBe(`/organizations/${CUSTOMER.id}/work`);
    // A business the person does not belong to is not a return address.
    expect(await password({ next: '/organizations/00000000-0000-4000-8000-0000000000ff/work' })).toBe(home(CUSTOMER.id));
  });

  it('the /organizations page sends a member with the cookie into their business instead of the founding form', async () => {
    edges.organizations.mockResolvedValue([CUSTOMER, GOLD]);
    edges.operating.mockResolvedValue({ id: GOLD.id });
    jar.set(...STALE_PLAN);
    await expect(OrganizationsPage()).rejects.toThrow(`redirect:${home(GOLD.id)}`);
  });

  it('the /organizations page renders the welcome for somebody with no business', async () => {
    jar.set(...STALE_PLAN);
    const page = JSON.stringify(await OrganizationsPage(), (_key, value) => (typeof value === 'function' ? value.name : value));
    expect(page).toContain('"Welcome"');
    expect(page).not.toMatch(/operate|planKey/);
  });
});

describe('no GET records a plan', () => {
  it('Start, opened or prefetched, goes to Pricing and sets no cookie', async () => {
    for (const headers of [{}, { 'next-router-prefetch': '1', purpose: 'prefetch' }] as Record<string, string>[]) {
      const response = start(new NextRequest('http://localhost/start?plan=operate', { headers }));
      expect(response.status).toBe(308);
      expect(new URL(response.headers.get('location')!).pathname).toBe('/pricing');
      expect(response.headers.get('set-cookie')).toBeNull();
    }
    expect(jar.size).toBe(0);
  });

  it('the proxy clears a retired plan cookie and leaves the session, the last business and an invitation alone', () => {
    const request = new NextRequest('http://localhost/pricing', {
      headers: { cookie: 'gold.chosen-plan=operate; sb-local-auth-token=session; gold.last-organization=org; gold.pending-invite=abc' },
    });
    const cookies = clearRetiredCookies(request, NextResponse.next()).headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(/^gold\.chosen-plan=;/);
    expect(cookies[0]).toMatch(/Path=\//);
    expect(cookies[0]).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(RETIRED_COOKIES).toEqual(['gold.chosen-plan']);
  });

  it('the proxy sets nothing for a request without the retired cookie', () => {
    const request = new NextRequest('http://localhost/pricing', { headers: { cookie: 'sb-local-auth-token=session' } });
    expect(clearRetiredCookies(request, NextResponse.next()).headers.getSetCookie()).toEqual([]);
  });
});

describe('founding a business buys nothing', () => {
  it('ignores a posted plan, writes no subscription and opens Choose a starting point', async () => {
    edges.createOrganization.mockResolvedValue('new-org');
    const data = new FormData();
    for (const [key, value] of Object.entries({ name: 'Acme', timezone: 'America/Toronto', currency: 'CAD', countryCode: 'CA', planKey: 'operate' })) data.set(key, value);
    await expect(createBusinessAction({ error: null }, data)).rejects.toThrow('redirect:/organizations/new-org/setup/proposal');
    expect(edges.createOrganization).toHaveBeenCalledTimes(1);
    expect(edges.rpc).not.toHaveBeenCalled();
  });
});

describe('nothing left reads purchase intent', () => {
  const WEB = path.resolve(__dirname, '../..');
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
  const sources = ['app', 'features', 'lib', 'components'].flatMap((root) => walk(path.join(WEB, root)));
  const read = (file: string) => readFileSync(file, 'utf8');

  it('names the plan cookie only to retire it, and calls choose_platform_plan nowhere', () => {
    const offenders = sources
      .filter((file) => !file.endsWith(path.join('lib', 'route', 'retired-cookies.ts')) && !file.endsWith('database.types.ts'))
      .filter((file) => /gold\.chosen-plan|choose_platform_plan|chosen-plan'/.test(read(file)))
      .map((file) => path.relative(WEB, file));
    expect(offenders).toEqual([]);
  });

  it('Pricing links to no Start address and shows no price', () => {
    const pricing = read(path.join(WEB, 'app', '(gildops-site)', 'pricing', 'page.tsx'));
    expect(pricing).not.toMatch(/\/start|formatMoney|amountMinor|prices\./);
  });
});
