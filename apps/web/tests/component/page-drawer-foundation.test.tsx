// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PagePanel, SupportTrigger, WorkspaceRailProvider, useWorkspaceRail } from '@/components/panels/workspace-right-rail';
import { SupportRegistrar } from '@/components/panels/support-registrar';
import {
  PageDrawer,
  PageDrawerContent,
  PageDrawerHeader,
  PageDrawerTitle,
  PageDrawerTrigger,
  PageDrawerView,
  usePageDrawerUnsavedChanges,
  usePageDrawerViews,
} from '@/components/panels/page-drawer';
import { useFormDirty } from '@/components/controls/use-form-dirty';
import { ShellLayoutProvider } from '@/components/layout/shell-layout-context';
import { SidebarProvider, useSidebar } from '@/components/ui/sidebar';

/** A form that reports its own unsaved input, as real drawer forms do; `label` names its one field. */
function Field({ label }: { label: string }) {
  const { ref, dirty, onChange } = useFormDirty();
  usePageDrawerUnsavedChanges(dirty);
  return (
    <form ref={ref} onChange={onChange}>
      <label htmlFor={label}>{label}</label>
      <input id={label} name={label} defaultValue="" />
    </form>
  );
}

/** The shell as far as drawers see it: an account's preference scope (the shell's digest), the rail and the page panel. */
function Harness({ children, scope = 'acct-a' }: { children: React.ReactNode; scope?: string | null }) {
  return (
    <ShellLayoutProvider value={{ open: true, viewport: 'desktop', preferenceScope: scope }}>
      <WorkspaceRailProvider>{children}<PagePanel /></WorkspaceRailProvider>
    </ShellLayoutProvider>
  );
}
const WIDTH_KEY = (scope: string) => `gold.page-drawer.width.v1.${scope}.test.inspector`;

const confirmation = () => screen.queryByRole('dialog', { name: 'Discard unsaved changes?' });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 10)));
async function type(user: ReturnType<typeof userEvent.setup>, label: string, text: string) {
  await user.type(screen.getByLabelText(label), text);
  await settle();
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  window.localStorage.clear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('unsaved changes are tracked per form', () => {
  function TwoForms() {
    const [showB, setShowB] = useState(true);
    return (
      <PageDrawer>
        <PageDrawerTrigger>Open</PageDrawerTrigger>
        <PageDrawerContent>
          <PageDrawerHeader><PageDrawerTitle>Two forms</PageDrawerTitle></PageDrawerHeader>
          <Field label="A" />
          {showB ? <Field label="B" /> : null}
          <button type="button" onClick={() => setShowB(false)}>Remove B</button>
        </PageDrawerContent>
      </PageDrawer>
    );
  }

  it('a clean form B does not clear a changed form A', async () => {
    const user = userEvent.setup();
    render(<Harness><TwoForms /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await type(user, 'A', 'x');
    await type(user, 'B', 'y');
    await user.clear(screen.getByLabelText('B'));
    await settle();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(confirmation()).toBeInTheDocument();
  });

  it('unmounting form B leaves form A protected', async () => {
    const user = userEvent.setup();
    render(<Harness><TwoForms /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await type(user, 'A', 'x');
    await user.click(screen.getByRole('button', { name: 'Remove B' }));
    await settle();
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(confirmation()).toBeInTheDocument();
  });

  it('closes at once when every form is unchanged', async () => {
    const user = userEvent.setup();
    render(<Harness><TwoForms /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Two forms' })).not.toBeInTheDocument();
  });
});

describe('views inside one drawer', () => {
  function Settings({ initialView }: { initialView?: string | string[] }) {
    return (
      <PageDrawer initialView={initialView}>
        <PageDrawerTrigger>Open settings</PageDrawerTrigger>
        <PageDrawerContent>
          <PageDrawerView name="settings" title="Calendar settings" footer={<span>Settings footer</span>}>
            <Push to="calendars">Connected calendars</Push>
            <Field label="Settings name" />
          </PageDrawerView>
          <PageDrawerView name="calendars" title="Connected calendars" actions={<button type="button">Refresh</button>}>
            <Push to="google">Google Calendar</Push>
          </PageDrawerView>
          <PageDrawerView name="google" title="Google Calendar">
            <Push to="sync">Synchronization settings</Push>
          </PageDrawerView>
          <PageDrawerView name="sync" title="Synchronization settings" footer={<span>Sync footer</span>}>
            <Field label="Interval" />
          </PageDrawerView>
        </PageDrawerContent>
      </PageDrawer>
    );
  }
  function Push({ to, children }: { to: string; children: React.ReactNode }) {
    const { push } = usePageDrawerViews();
    return <button type="button" onClick={() => push(to)}>{children}</button>;
  }

  it('goes deeper in one drawer with a Back control, a dynamic title and per-view header and footer', async () => {
    const user = userEvent.setup();
    render(<Harness><Settings /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    expect(screen.getByRole('dialog', { name: 'Calendar settings' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Back/ })).not.toBeInTheDocument();
    expect(screen.getByText('Settings footer')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Connected calendars' }));
    const drawer = screen.getByRole('dialog', { name: 'Connected calendars' });
    expect(screen.getAllByRole('dialog').filter((node) => node.dataset.pageDrawer !== undefined)).toHaveLength(1);
    expect(within(drawer).getByRole('button', { name: 'Refresh' })).toBeVisible();
    expect(screen.queryByText('Settings footer')).not.toBeVisible();
    // The view underneath stays mounted but is hidden, so its controls are not reachable twice.
    expect(screen.queryByRole('button', { name: 'Connected calendars' })).not.toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Back to Calendar settings' })).toBeVisible();
  });

  it('shows the path once a drawer is two levels deep, and Back returns one level', async () => {
    const user = userEvent.setup();
    render(<Harness><Settings /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    await user.click(screen.getByRole('button', { name: 'Connected calendars' }));
    await user.click(screen.getByRole('button', { name: 'Google Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Synchronization settings' }));
    const path = screen.getByRole('navigation', { name: 'Panel path' });
    expect(within(path).getAllByRole('button').map((node) => node.textContent)).toEqual(['Calendar settings', 'Connected calendars', 'Google Calendar']);
    await user.click(screen.getByRole('button', { name: 'Back to Google Calendar' }));
    expect(screen.getByRole('dialog', { name: 'Google Calendar' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Panel path' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('navigation', { name: 'Panel path' })).getByRole('button', { name: 'Calendar settings' }));
    expect(screen.getByRole('dialog', { name: 'Calendar settings' })).toBeInTheDocument();
  });

  it('keeps an earlier view as it was and returns focus to the control that went deeper', async () => {
    const user = userEvent.setup();
    render(<Harness><Settings /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    await type(user, 'Settings name', 'Studio');
    const deeper = screen.getByRole('button', { name: 'Connected calendars' });
    await user.click(deeper);
    await user.click(screen.getByRole('button', { name: 'Back to Calendar settings' }));
    expect(screen.getByLabelText('Settings name')).toHaveValue('Studio');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Connected calendars' })).toHaveFocus());
  });

  it('Back asks only about the view it leaves; Close leaves the whole drawer', async () => {
    const user = userEvent.setup();
    render(<Harness><Settings initialView={['calendars', 'google', 'sync']} /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    expect(screen.getByRole('dialog', { name: 'Synchronization settings' })).toBeInTheDocument();
    await type(user, 'Interval', '15');
    await user.click(screen.getByRole('button', { name: 'Back to Google Calendar' }));
    expect(confirmation()).toBeInTheDocument();
    expect(within(confirmation()!).getByText(/Discarding goes back/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(confirmation()).not.toBeInTheDocument());
    expect(screen.getByLabelText('Interval')).toHaveValue('15');
    await user.click(screen.getByRole('button', { name: 'Back to Google Calendar' }));
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Google Calendar' })).toBeInTheDocument());
    // The departed view's changes went with it, so leaving now asks nothing.
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Google Calendar' })).not.toBeInTheDocument();
  });

  it('a change in an earlier view still protects Close from a deeper one, but not Back', async () => {
    const user = userEvent.setup();
    render(<Harness><Settings /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    await type(user, 'Settings name', 'Studio');
    await user.click(screen.getByRole('button', { name: 'Connected calendars' }));
    await user.click(screen.getByRole('button', { name: 'Back to Calendar settings' }));
    expect(confirmation()).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Connected calendars' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(confirmation()).toBeInTheDocument();
  });

  it('opens directly at a view and starts there again on the next opening', async () => {
    const user = userEvent.setup();
    render(<Harness><Settings initialView="google" /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    expect(screen.getByRole('dialog', { name: 'Google Calendar' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Synchronization settings' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'Open settings' }));
    expect(screen.getByRole('dialog', { name: 'Google Calendar' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Back to Calendar settings' }));
    expect(screen.getByRole('dialog', { name: 'Calendar settings' })).toBeInTheDocument();
  });
});

describe('support modes protect unsaved input', () => {
  function Page() {
    return (
      <>
        <SupportTrigger mode="activity" />
        <SupportTrigger mode="configure" />
        <SupportRegistrar mode="activity" title="Work activity"><p>History</p></SupportRegistrar>
        <SupportRegistrar mode="configure" title="Work settings"><Field label="Type name" /></SupportRegistrar>
      </>
    );
  }

  it('asks before another mode replaces a changed Configure panel, and switches only after Discard', async () => {
    const user = userEvent.setup();
    render(<Harness><Page /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await type(user, 'Type name', 'Repairs');
    await user.click(screen.getByRole('button', { name: 'Activity' }));
    expect(confirmation()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep editing' }));
    await waitFor(() => expect(confirmation()).not.toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: 'Work settings' })).toBeInTheDocument();
    expect(screen.getByLabelText('Type name')).toHaveValue('Repairs');
    await user.click(screen.getByRole('button', { name: 'Activity' }));
    await user.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Work activity' })).toBeInTheDocument());
  });

  it('pressing the open mode’s trigger again cannot close changed input without asking, however often', async () => {
    const user = userEvent.setup();
    render(<Harness><Page /></Harness>);
    const settings = screen.getByRole('button', { name: 'Settings' });
    await user.click(settings);
    await type(user, 'Type name', 'Repairs');
    fireEvent.click(settings);
    fireEvent.click(settings);
    expect(confirmation()).toBeInTheDocument();
    // The modal confirmation hides the page from assistive technology while it asks; the drawer is still there.
    expect(screen.getByRole('dialog', { name: 'Work settings', hidden: true })).toBeInTheDocument();
  });

  it('switches straight away when nothing is changed', async () => {
    const user = userEvent.setup();
    render(<Harness><Page /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Settings' }));
    await user.click(screen.getByRole('button', { name: 'Activity' }));
    expect(confirmation()).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Work activity' })).toBeInTheDocument();
  });
});

describe('covering, expanding and resizing keep the drawer mounted', () => {
  function Inspector() {
    return (
      <PageDrawer size="wide" resizable expandable widthKey="test.inspector">
        <PageDrawerTrigger>Open inspector</PageDrawerTrigger>
        <PageDrawerContent>
          <PageDrawerHeader><PageDrawerTitle>Inspector</PageDrawerTitle></PageDrawerHeader>
          <Field label="Note" />
        </PageDrawerContent>
      </PageDrawer>
    );
  }
  function AgentButton() {
    const { openAgent, closeAgent } = useWorkspaceRail();
    return <><button type="button" onClick={() => openAgent()}>Agent on</button><button type="button" onClick={closeAgent}>Agent off</button></>;
  }

  it('Expand and Restore change only the size: typed input, focus and the open drawer stay', async () => {
    const user = userEvent.setup();
    render(<Harness><Inspector /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open inspector' }));
    await type(user, 'Note', 'kept');
    const input = screen.getByLabelText('Note');
    const panel = document.querySelector<HTMLElement>('aside[aria-label="Page panel"]')!;
    await user.click(screen.getByRole('button', { name: 'Expand panel' }));
    expect(panel.dataset.presentation).toBe('expanded');
    expect(screen.getByRole('button', { name: 'Restore panel size' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Note')).toBe(input);
    await user.click(screen.getByRole('button', { name: 'Restore panel size' }));
    expect(panel.dataset.presentation).not.toBe('expanded');
    expect(screen.getByLabelText('Note')).toBe(input);
    expect(input).toHaveValue('kept');
    expect(screen.getByRole('button', { name: 'Expand panel' })).toHaveFocus();
  });

  it('resizes by keyboard within its bounds, restores on Enter, and remembers the width for its kind', async () => {
    const user = userEvent.setup();
    render(<Harness><Inspector /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open inspector' }));
    const handle = screen.getByRole('separator', { name: 'Resize panel' });
    expect(handle).toHaveAttribute('aria-valuenow', '640');
    handle.focus();
    await user.keyboard('{ArrowLeft}');
    expect(handle).toHaveAttribute('aria-valuenow', '664');
    expect(window.localStorage.getItem(WIDTH_KEY('acct-a'))).toBe('664');
    await user.keyboard('{Home}');
    expect(handle).toHaveAttribute('aria-valuenow', handle.getAttribute('aria-valuemin'));
    await user.keyboard('{Enter}');
    expect(handle).toHaveAttribute('aria-valuenow', '640');
    expect(window.localStorage.getItem(WIDTH_KEY('acct-a'))).toBeNull();
  });

  it('remembers a width per account: another account in this browser opens at the preferred size', async () => {
    const user = userEvent.setup();
    const first = render(<Harness scope="acct-a"><Inspector /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open inspector' }));
    screen.getByRole('separator', { name: 'Resize panel' }).focus();
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(window.localStorage.getItem(WIDTH_KEY('acct-a'))).toBe('688');
    first.unmount();

    const second = render(<Harness scope="acct-b"><Inspector /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open inspector' }));
    expect(screen.getByRole('separator', { name: 'Resize panel' })).toHaveAttribute('aria-valuenow', '640');
    second.unmount();

    render(<Harness scope="acct-a"><Inspector /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open inspector' }));
    expect(screen.getByRole('separator', { name: 'Resize panel' })).toHaveAttribute('aria-valuenow', '688');
    // The key names neither the account nor the record: only the digest and the drawer's own key.
    expect(Object.keys(window.localStorage)).toEqual([WIDTH_KEY('acct-a')]);
  });

  it.each(['wide', '-40', '12', '5000', ''])('ignores a stored width of %j and opens at the preferred size', async (stored) => {
    const user = userEvent.setup();
    window.localStorage.setItem(WIDTH_KEY('acct-a'), stored);
    render(<Harness><Inspector /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open inspector' }));
    expect(screen.getByRole('separator', { name: 'Resize panel' })).toHaveAttribute('aria-valuenow', '640');
  });

  it('remembers nothing where the shell names no account, and never stores Expand as a width', async () => {
    const user = userEvent.setup();
    render(<Harness scope={null}><Inspector /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open inspector' }));
    screen.getByRole('separator', { name: 'Resize panel' }).focus();
    await user.keyboard('{ArrowLeft}');
    await user.click(screen.getByRole('button', { name: 'Expand panel' }));
    await user.click(screen.getByRole('button', { name: 'Restore panel size' }));
    expect(Object.keys(window.localStorage)).toEqual([]);
    expect(screen.getByRole('separator', { name: 'Resize panel' })).toHaveAttribute('aria-valuenow', '664');
  });

  it('a plain drawer can be resized by default but offers Expand only when it asks for it', async () => {
    const user = userEvent.setup();
    render(<Harness><PageDrawer><PageDrawerTrigger>Open plain</PageDrawerTrigger><PageDrawerContent><PageDrawerHeader><PageDrawerTitle>Plain</PageDrawerTitle></PageDrawerHeader><p>Body</p></PageDrawerContent></PageDrawer></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open plain' }));
    expect(screen.getByRole('separator', { name: 'Resize panel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Expand panel' })).not.toBeInTheDocument();
  });

  it('a drawer that turns resizing off offers no resize handle', async () => {
    const user = userEvent.setup();
    render(<Harness><PageDrawer resizable={false}><PageDrawerTrigger>Open fixed</PageDrawerTrigger><PageDrawerContent><PageDrawerHeader><PageDrawerTitle>Fixed</PageDrawerTitle></PageDrawerHeader><p>Body</p></PageDrawerContent></PageDrawer></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open fixed' }));
    expect(screen.queryByRole('separator', { name: 'Resize panel' })).not.toBeInTheDocument();
  });

  it('a draft survives Agent covering the drawer and is still protected when it shows again', async () => {
    const user = userEvent.setup();
    render(<Harness><AgentButton /><Inspector /></Harness>);
    await user.click(screen.getByRole('button', { name: 'Open inspector' }));
    await type(user, 'Note', 'draft');
    await user.click(screen.getByRole('button', { name: 'Agent on' }));
    expect(document.querySelector('aside[aria-label="Page panel"]')).toHaveAttribute('aria-hidden', 'true');
    await user.click(screen.getByRole('button', { name: 'Agent off' }));
    expect(screen.getByLabelText('Note')).toHaveValue('draft');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(confirmation()).toBeInTheDocument();
  });
});

describe('the sidebar gives way to a drawer that would squeeze the page', () => {
  /** The content area beside the sidebar, as the browser would measure it (jsdom measures nothing). */
  let contentArea = 992;
  const innerWidth = window.innerWidth;
  beforeEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ width: contentArea, height: 800, left: 288, right: 288 + contentArea, top: 0, bottom: 800, x: 288, y: 0, toJSON: () => ({}) }));
    document.cookie = 'sidebar_state=; max-age=0; path=/';
  });
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: innerWidth });
    vi.restoreAllMocks();
  });

  function SidebarState() {
    const { state, toggleSidebar } = useSidebar();
    return <><output data-testid="sidebar">{state}</output><button type="button" onClick={toggleSidebar}>Toggle sidebar</button></>;
  }
  function Desk({ open = true, children }: { open?: boolean; children: React.ReactNode }) {
    return (
      <ShellLayoutProvider value={{ open, viewport: 'desktop', preferenceScope: 'acct-a' }}>
        <WorkspaceRailProvider>
          <SidebarProvider defaultOpen={open}><SidebarState />{children}<PagePanel /></SidebarProvider>
        </WorkspaceRailProvider>
      </ShellLayoutProvider>
    );
  }
  function GoDeeper() {
    const { push } = usePageDrawerViews();
    return <button type="button" onClick={() => push('detail')}>Deeper</button>;
  }
  function Record() {
    return (
      <PageDrawer resizable expandable>
        <PageDrawerTrigger>Open record</PageDrawerTrigger>
        <PageDrawerContent>
          <PageDrawerView name="summary" title="Summary"><GoDeeper /></PageDrawerView>
          <PageDrawerView name="detail" title="Detail"><p>Detail</p></PageDrawerView>
        </PageDrawerContent>
      </PageDrawer>
    );
  }
  const sidebar = () => screen.getByTestId('sidebar').textContent;
  const saved = () => document.cookie.match(/sidebar_state=(\w+)/)?.[1] ?? null;

  it('collapses an expanded sidebar while drawers are open, keeps it through internal views, and restores it on close without saving', async () => {
    contentArea = 992; // 1280 with the sidebar expanded: a standard drawer would leave the page 544px.
    const user = userEvent.setup();
    render(<Desk><Record /></Desk>);
    expect(sidebar()).toBe('expanded');
    await user.click(screen.getByRole('button', { name: 'Open record' }));
    expect(sidebar()).toBe('collapsed');
    expect(document.querySelector('aside[aria-label="Page panel"]')).toHaveAttribute('data-presentation', 'docked');
    await user.click(screen.getByRole('button', { name: 'Deeper' }));
    expect(sidebar()).toBe('collapsed');
    await user.click(screen.getByRole('button', { name: 'Back to Summary' }));
    expect(sidebar()).toBe('collapsed');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expect(sidebar()).toBe('expanded');
    expect(saved()).toBeNull();
  });

  it('leaves the sidebar expanded when the drawer fits beside a page of the preferred width', async () => {
    contentArea = 1152; // 1440 with the sidebar expanded: 704px left for the page.
    const user = userEvent.setup();
    render(<Desk><Record /></Desk>);
    await user.click(screen.getByRole('button', { name: 'Open record' }));
    await settle();
    expect(sidebar()).toBe('expanded');
  });

  it('never expands a sidebar the person had collapsed', async () => {
    contentArea = 1224;
    const user = userEvent.setup();
    render(<Desk open={false}><Record /></Desk>);
    await user.click(screen.getByRole('button', { name: 'Open record' }));
    expect(sidebar()).toBe('collapsed');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expect(sidebar()).toBe('collapsed');
  });

  it('a manual toggle while the drawer is open wins: it is not collapsed again, and closing leaves it as chosen', async () => {
    contentArea = 992;
    const user = userEvent.setup();
    render(<Desk><Record /></Desk>);
    await user.click(screen.getByRole('button', { name: 'Open record' }));
    expect(sidebar()).toBe('collapsed');
    await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
    await settle();
    expect(sidebar()).toBe('expanded');
    // The person's own choice is the saved one, as any toggle is.
    expect(saved()).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expect(sidebar()).toBe('expanded');
    // The next drawer starts afresh.
    await user.click(screen.getByRole('button', { name: 'Open record' }));
    expect(sidebar()).toBe('collapsed');
  });

  it('collapsing by hand while the drawer is open is kept after it closes', async () => {
    contentArea = 1152;
    const user = userEvent.setup();
    render(<Desk><Record /></Desk>);
    await user.click(screen.getByRole('button', { name: 'Open record' }));
    expect(sidebar()).toBe('expanded');
    await user.click(screen.getByRole('button', { name: 'Toggle sidebar' }));
    expect(sidebar()).toBe('collapsed');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await settle();
    expect(sidebar()).toBe('collapsed');
    expect(saved()).toBe('false');
  });
});
