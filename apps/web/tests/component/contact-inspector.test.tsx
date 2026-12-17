// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PagePanel, useWorkspaceRail, WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';
import { ContactInspector, ContactInspectorFocusReturn, ContactPreviewLink } from '@/features/crm/customers/contact-inspector';
import type { InspectedContact } from '@/lib/application/crm/contact-inspector';
import { formatPhoneForDisplay } from '@/lib/display/phone';
import type { Contact } from '@/lib/domain/contacts/contacts';

/**
 * Preview branch: the Contacts directory's contact panel. Its open state is the `?contact=` address,
 * so however it closes (Back, Escape or its close control) focus returns to the Preview control.
 */
const route = vi.hoisted(() => ({ contact: null as string | null, push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(route.contact ? `contact=${route.contact}` : ''),
  useRouter: () => ({ push: route.push, replace: vi.fn(), refresh: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/organizations/org/crm/contacts',
}));
vi.mock('next/link', () => ({ default: ({ children, scroll, ...props }: { children: ReactNode; scroll?: boolean }) => <a data-scroll={String(scroll)} {...props}>{children}</a> }));
vi.mock('@/features/shell/org-shell', () => ({ useNavigationLayout: () => 'continuous' }));

const ADA = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';
const inspected = (id: string, name: string): InspectedContact => ({
  contact: { id, name, contactType: 'person', archivedAt: null, companyId: null, companyName: null, phone: null, email: null } as unknown as Contact,
  classification: [],
  opportunities: { state: 'ready', rows: [], total: 0 },
  activity: { state: 'ready', rows: [], total: 0 },
});
const NAMES: Record<string, string> = { [ADA]: 'Ada Lovelace', [BEN]: 'Ben Okafor' };

// The directory is drawn again for each address, as the server page is: the Preview control that
// opened the panel is not the element on the page once it closes, so the panel's own focus return
// has nothing to go back to and the directory's focus return must find the contact's new control.
function Directory() {
  return (
    <WorkspaceRailProvider>
      <ul key={`directory:${route.contact ?? ''}`}>{Object.entries(NAMES).map(([id, name]) => <li key={id}>{name}<ContactPreviewLink href={`?contact=${id}`} contactId={id} name={name} /></li>)}</ul>
      <ContactInspectorFocusReturn />
      {route.contact ? <ContactInspector key={route.contact} organizationId="org" inspected={inspected(route.contact, NAMES[route.contact])} closeHref="/organizations/org/crm/contacts" mayCall={false} timezone="UTC" /> : null}
      <PagePanel />
    </WorkspaceRailProvider>
  );
}

/** Opens Ben's panel the way the Preview link does: the address gains `?contact=`. */
function openBen() {
  const view = render(<Directory />);
  screen.getByRole('link', { name: 'Preview Ben Okafor' }).focus();
  route.contact = BEN;
  view.rerender(<Directory />);
  return view;
}
const navigateBack = (view: ReturnType<typeof render>) => { route.contact = null; view.rerender(<Directory />); };

beforeEach(() => {
  route.contact = null;
  route.push.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  // jsdom draws nothing, so every element is shown; the browser's own visibility check is supplied.
  HTMLElement.prototype.checkVisibility = () => true;
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the contact panel beside the directory', () => {
  it('returns focus to the contact’s Preview control after the browser’s Back, which runs no close handler', async () => {
    const view = openBen();
    expect(await screen.findByRole('dialog', { name: 'Ben Okafor' })).toBeInTheDocument();
    navigateBack(view);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Preview Ben Okafor' })));
    expect(route.push).not.toHaveBeenCalled();
  });

  it.each([
    ['Escape', (user: ReturnType<typeof userEvent.setup>) => user.keyboard('{Escape}')],
    ['the close control', (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Close' }))],
  ])('closes from %s by returning to the directory address, then returns focus to the Preview control', async (_how, close) => {
    const user = userEvent.setup();
    const view = openBen();
    expect(await screen.findByRole('dialog', { name: 'Ben Okafor' })).toBeInTheDocument();
    await close(user);
    expect(route.push).toHaveBeenCalledWith('/organizations/org/crm/contacts', { scroll: false });
    navigateBack(view);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Preview Ben Okafor' })));
  });

  it('moves no focus when the page is opened with no panel having been open', async () => {
    render(<Directory />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(document.activeElement).toBe(document.body);
  });
});

describe('the contact panel and organization Activity', () => {
  function Probe() {
    const { activityFilter } = useWorkspaceRail();
    return <p data-testid="activity-filter">{JSON.stringify(activityFilter)}</p>;
  }

  it('opens organization Activity narrowed to the contact, and offers nothing where Activity is not available', async () => {
    route.contact = ADA;
    const view = render(<WorkspaceRailProvider organizationActivity={<Probe />}><ContactInspector organizationId="org" inspected={inspected(ADA, 'Ada Lovelace')} closeHref="/organizations/org/crm/contacts" mayCall={false} timezone="UTC" /><PagePanel /></WorkspaceRailProvider>);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'View all activity' }));
    expect(JSON.parse((await screen.findByTestId('activity-filter')).textContent!)).toEqual({ label: 'Ada Lovelace', entity: { type: 'customer', id: ADA } });
    view.unmount();
    render(<WorkspaceRailProvider><ContactInspector organizationId="org" inspected={inspected(ADA, 'Ada Lovelace')} closeHref="/organizations/org/crm/contacts" mayCall={false} timezone="UTC" /><PagePanel /></WorkspaceRailProvider>);
    await screen.findByRole('dialog', { name: 'Ada Lovelace' });
    expect(screen.queryByRole('button', { name: 'View all activity' })).toBeNull();
  });
});

describe('the contact panel’s composition', () => {
  const unclassified = (): InspectedContact => ({
    ...inspected(ADA, 'Ada Lovelace'),
    contact: { id: ADA, name: 'Ada Lovelace', contactType: 'unspecified', archivedAt: null, companyId: null, companyName: null, phone: '+14165550142', email: 'ada@example.test' } as unknown as Contact,
    classification: [{ label: 'Lifecycle', value: 'Unclassified' }],
  });
  const open = (mayCall = true) => render(<WorkspaceRailProvider><ContactInspector organizationId="org" inspected={unclassified()} closeHref="/organizations/org/crm/contacts" mayCall={mayCall} timezone="UTC" /><PagePanel /></WorkspaceRailProvider>);
  const innerWidth = window.innerWidth;
  afterEach(() => Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth }));

  it('labels the contact’s type and its lifecycle separately, so an unset type never reads as an unset lifecycle', async () => {
    open();
    const details = await screen.findByLabelText('Contact details');
    const pairs = [...details.querySelectorAll('dt')].map((term) => `${term.textContent}: ${term.nextElementSibling?.textContent}`);
    expect(pairs).toEqual(['Type: Needs classification', `Phone: ${formatPhoneForDisplay('+14165550142')}`, 'Email: ada@example.test', 'Lifecycle: Unclassified']);
  });

  it('ends the footer with Call, after Open full record', async () => {
    open();
    await screen.findByRole('dialog', { name: 'Ada Lovelace' });
    const footer = document.querySelector<HTMLElement>('[data-drawer-footer]')!;
    expect([...footer.querySelectorAll('a, button')].map((control) => control.textContent)).toEqual(['Open full record', 'Call']);
  });

  it('keeps Open full record at the trailing edge when calling is not available', async () => {
    open(false);
    await screen.findByRole('dialog', { name: 'Ada Lovelace' });
    const task = document.querySelector<HTMLElement>('[data-footer-task]')!;
    expect([...task.children].map((control) => control.textContent)).toEqual(['Open full record']);
  });

  it('is resizable and expandable beside the directory, and the whole screen on a phone with no Expand to offer', async () => {
    const view = open();
    await screen.findByRole('dialog', { name: 'Ada Lovelace' });
    expect(screen.getByRole('separator', { name: 'Resize panel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand panel' })).toBeInTheDocument();
    view.unmount();
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    open();
    await screen.findByRole('dialog', { name: 'Ada Lovelace' });
    expect(document.querySelector('aside[aria-label="Page panel"]')).toHaveAttribute('data-presentation', 'fullscreen');
    expect(screen.queryByRole('button', { name: 'Expand panel' })).toBeNull();
    expect(screen.queryByRole('separator', { name: 'Resize panel' })).toBeNull();
  });
});
