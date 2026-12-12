import { describe, expect, it } from 'vitest';
import { redirectTarget, requestedDestination, returnPathOrganizationId, safeReturnPath, withReturnPath } from '@/lib/route/return-path';

const ORG = '0b5f6c1e-8d2a-4c3b-9e7f-1a2b3c4d5e6f';
const OTHER = '9f8e7d6c-5b4a-4321-8fed-cba987654321';

describe('safeReturnPath — only operator paths of this application', () => {
  it('keeps a business page with its record and view', () => {
    expect(safeReturnPath(`/organizations/${ORG}/finance/invoices/abc`)).toBe(`/organizations/${ORG}/finance/invoices/abc`);
    expect(safeReturnPath(`/organizations/${ORG}/crm/contacts?view=table&tag=vip&page=2`)).toBe(`/organizations/${ORG}/crm/contacts?view=table&tag=vip&page=2`);
    expect(safeReturnPath(`/organizations/${ORG}`)).toBe(`/organizations/${ORG}`);
    expect(safeReturnPath('/settings/account')).toBe('/settings/account');
    expect(safeReturnPath('/settings')).toBe('/settings');
  });

  it('drops the fragment and Next transport parameters', () => {
    expect(safeReturnPath(`/organizations/${ORG}/crm?_rsc=1x2y&view=list#top`)).toBe(`/organizations/${ORG}/crm?view=list`);
  });

  it('refuses anything that leaves the application or its operator surfaces', () => {
    for (const candidate of [
      'https://evil.example/organizations/' + ORG,
      '//evil.example/organizations/' + ORG,
      '/\\evil.example',
      `/organizations/${ORG}\\..\\..\\login`,
      'javascript:alert(1)',
      `/organizations/${ORG}/../../login`,
      `/organizations/${ORG}/%2e%2e/%2e%2e/login`,
      '/login',
      '/sign-up',
      '/organizations',
      '/organizations/accept-invite/abc',
      '/organizations/not-a-uuid/home',
      '/settingsx',
      '/auth/callback',
      '/portal/token',
      '/',
      '',
      'organizations/' + ORG,
      `/organizations/${ORG}/home\n`,
      `/organizations/${ORG}/home\u0000`,
      '/organizations/' + ORG + '/' + 'a'.repeat(2100),
      null,
      undefined,
      42,
      [`/organizations/${ORG}`],
    ]) {
      expect(safeReturnPath(candidate), String(candidate)).toBeNull();
    }
  });

  it('names the business a path belongs to', () => {
    expect(returnPathOrganizationId(`/organizations/${ORG.toUpperCase()}/crm`)).toBe(ORG);
    expect(returnPathOrganizationId('/settings/account')).toBeNull();
  });
});

describe('requestedDestination — never more access than a direct visit', () => {
  it('opens a business page only for a member of that business', () => {
    expect(requestedDestination(`/organizations/${ORG}/finance/invoices/1`, [{ id: ORG }])).toBe(`/organizations/${ORG}/finance/invoices/1`);
    expect(requestedDestination(`/organizations/${ORG}/finance/invoices/1`, [{ id: OTHER }])).toBeNull();
    expect(requestedDestination(`/organizations/${ORG}/crm`, [])).toBeNull();
  });

  it('opens personal Settings for anyone signed in, and nothing for a refused path', () => {
    expect(requestedDestination('/settings/appearance', [])).toBe('/settings/appearance');
    expect(requestedDestination('https://evil.example', [{ id: ORG }])).toBeNull();
    expect(requestedDestination(null, [{ id: ORG }])).toBeNull();
  });
});

describe('redirectTarget — the proxy keeps the page a signed-out visit asked for', () => {
  const base = { target: '/login', signedIn: false, method: 'GET' };

  it('sends a signed-out page visit to log in with the page attached', () => {
    const target = redirectTarget({ ...base, pathname: `/organizations/${ORG}/crm/contacts/7`, search: '?tab=activity' });
    expect(target).toBe(`/login?next=${encodeURIComponent(`/organizations/${ORG}/crm/contacts/7?tab=activity`)}`);
    expect(new URL(target, 'https://x').searchParams.get('next')).toBe(`/organizations/${ORG}/crm/contacts/7?tab=activity`);
  });

  it('attaches nothing for a form post, a landing path or anything outside the operator surfaces', () => {
    expect(redirectTarget({ ...base, method: 'POST', pathname: `/organizations/${ORG}/crm`, search: '' })).toBe('/login');
    expect(redirectTarget({ ...base, pathname: '/organizations', search: '' })).toBe('/login');
    expect(redirectTarget({ ...base, pathname: '/dev/other', search: '' })).toBe('/login');
  });

  it('sends a signed-in visit to log in straight on to a checked page, else the ordinary landing', () => {
    const next = `/organizations/${ORG}/finance/invoices/1`;
    expect(redirectTarget({ target: '/organizations', signedIn: true, method: 'GET', pathname: '/login', search: `?next=${encodeURIComponent(next)}` })).toBe(next);
    expect(redirectTarget({ target: '/organizations', signedIn: true, method: 'GET', pathname: '/login', search: '?next=%2F%2Fevil.example' })).toBe('/organizations');
    expect(redirectTarget({ target: '/organizations', signedIn: true, method: 'GET', pathname: '/login', search: '' })).toBe('/organizations');
  });

  it('can never loop back to a sign-in screen', () => {
    for (const pathname of ['/login', '/sign-up']) {
      expect(redirectTarget({ target: '/organizations', signedIn: true, method: 'GET', pathname, search: `?next=${encodeURIComponent(pathname)}` })).toBe('/organizations');
    }
  });
});

describe('withReturnPath', () => {
  it('attaches only a safe address', () => {
    expect(withReturnPath('/sign-up', '/settings/account')).toBe('/sign-up?next=%2Fsettings%2Faccount');
    expect(withReturnPath('/sign-up', '//evil.example')).toBe('/sign-up');
    expect(withReturnPath('/sign-up', null)).toBe('/sign-up');
  });
});
