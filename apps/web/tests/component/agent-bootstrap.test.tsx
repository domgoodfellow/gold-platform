// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AgentTrigger, WorkspaceRailProvider, WorkspaceRightRail } from '@/components/panels/workspace-right-rail';
import { TenantAgentRail } from '@/features/agent/tenant-agent-rail';
import type { AgentBootstrapState } from '@/features/agent/actions';

const bootstrap = vi.hoisted(() => vi.fn());
const upload = vi.hoisted(() => vi.fn());
const openConversation = vi.hoisted(() => vi.fn());
const place = vi.hoisted(() => ({ pathname: '/organizations/org/crm', search: '' }));
vi.mock('@/features/agent/actions', () => ({
  loadAgentBootstrapAction: bootstrap, askAction: vi.fn(), decideAction: vi.fn(),
  openConversationAction: openConversation, removeAttachmentAction: vi.fn(), uploadAttachmentAction: upload,
  workTypeNameAction: vi.fn(async () => 'Intake visit'),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), useSearchParams: () => new URLSearchParams(place.search),
  usePathname: () => place.pathname }));

const success: AgentBootstrapState = {
  error: null, canAnswer: true, conversations: [], initialConversation: null, identity: 'Built-in Internal Assistant',
};
function Harness({ organizationId = 'org', canManageAgent = false }: { organizationId?: string; canManageAgent?: boolean }) {
  return <TooltipProvider><WorkspaceRailProvider>
    <AgentTrigger />
    <WorkspaceRightRail main={<div>The page</div>} />
    <TenantAgentRail organizationId={organizationId} organizationName="Business" timezone="America/Toronto" mayAsk canManageAgent={canManageAgent} />
  </WorkspaceRailProvider></TooltipProvider>;
}
beforeEach(() => {
  place.pathname = '/organizations/org/crm';
  place.search = '';
  bootstrap.mockReset();
  upload.mockReset();
  openConversation.mockReset();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Agent bootstrap recovery', () => {
  it.each(['rejected request', 'database error'])('shows a visible error and successful Retry after a %s', async (kind) => {
    const user = userEvent.setup();
    if (kind === 'rejected request') bootstrap.mockRejectedValueOnce(new Error('Failed to fetch'));
    else bootstrap.mockResolvedValueOnce({ ...success, error: 'Could not load your Agent conversation history. Try again.', errorCode: 'database' });
    let complete!: (result: AgentBootstrapState) => void;
    bootstrap.mockReturnValueOnce(new Promise<AgentBootstrapState>((resolve) => { complete = resolve; }));
    render(<Harness />);
    expect(bootstrap).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Agent' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(kind === 'database error' ? 'conversation history' : 'Could not connect');
    expect(screen.queryByText('Loading…')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByRole('status')).toHaveTextContent('Loading…');
    await act(async () => complete(success));
    expect(await screen.findByRole('textbox', { name: 'Message to the Agent' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'History' })).toBeInTheDocument();
    expect(screen.queryByText(/signed-in operator scope/)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(bootstrap).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole('button', { name: 'Agent' }));
    await user.click(screen.getByRole('button', { name: 'Agent' }));
    expect(bootstrap).toHaveBeenCalledTimes(2);
  });

  it('retains a composer draft while retrying an identity warning', async () => {
    const user = userEvent.setup();
    const conversation = { id: 'previous-chat', title: 'Previous conversation', createdAt: '2026-10-09T12:00:00Z', lastActivityAt: '2026-10-09T12:00:00Z' };
    const history = { ...success, conversations: [conversation], initialConversation: { id: conversation.id, runs: [] } };
    bootstrap.mockResolvedValueOnce({ ...history, identityError: 'Agent identity could not be loaded. Using Built-in Internal Assistant.' });
    let complete!: (result: AgentBootstrapState) => void;
    bootstrap.mockReturnValueOnce(new Promise<AgentBootstrapState>((resolve) => { complete = resolve; }));
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Agent' }));
    await screen.findByRole('alert');
    await user.click(screen.getByRole('button', { name: 'New chat' }));
    await user.type(screen.getByRole('textbox'), 'Keep this draft');
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getByRole('button', { name: 'Retrying…' })).toBeDisabled();
    expect(screen.getByRole('textbox')).toHaveValue('Keep this draft');
    await act(async () => complete(history));
    expect(screen.getByRole('textbox')).toHaveValue('Keep this draft');
    expect(screen.queryByText('Previous conversation')).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('ignores a late bootstrap response from the previous organization', async () => {
    const user = userEvent.setup();
    let complete!: (result: AgentBootstrapState) => void;
    bootstrap.mockReturnValueOnce(new Promise<AgentBootstrapState>((resolve) => { complete = resolve; }));
    bootstrap.mockResolvedValueOnce({ ...success, conversations: [{ id: 'other-chat', title: 'Current organization conversation', createdAt: '2026-10-09T12:00:00Z', lastActivityAt: '2026-10-09T12:00:00Z' }], initialConversation: { id: 'other-chat', runs: [] } });
    const { rerender } = render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Agent' }));
    rerender(<Harness organizationId="other-org" />);
    await screen.findByText('Current organization conversation');
    await act(async () => complete({ ...success, conversations: [{ id: 'previous-chat', title: 'Previous organization conversation', createdAt: '2026-10-09T12:00:00Z', lastActivityAt: '2026-10-09T12:00:00Z' }], initialConversation: { id: 'previous-chat', runs: [] } }));
    expect(screen.queryByText('Previous organization conversation')).not.toBeInTheDocument();
    expect(bootstrap).toHaveBeenLastCalledWith('other-org');
  });

  it('keeps uploading and uploaded attachments and selected History across close/reopen', async () => {
    const conversation = { id: 'saved-chat', title: 'Saved conversation', createdAt: '2026-10-09T12:00:00Z', lastActivityAt: '2026-10-09T12:00:00Z' };
    bootstrap.mockResolvedValueOnce({ ...success, conversations: [conversation] });
    openConversation.mockResolvedValueOnce({ error: null, conversationId: conversation.id, runs: [] });
    let complete!: (result: { error: null; attachment: { id: string; fileName: string; mimeType: string; sizeBytes: number } }) => void;
    upload.mockReturnValueOnce(new Promise((resolve) => { complete = resolve; }));
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Agent' }));
    await screen.findByRole('textbox');
    await userEvent.type(screen.getByRole('textbox'), 'Draft with attachment');
    await userEvent.upload(document.querySelector<HTMLInputElement>('input[type="file"]')!, new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    expect(screen.getByRole('button', { name: 'Cancel notes.txt' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Agent' }));
    await act(async () => complete({ error: null, attachment: { id: 'document-id', fileName: 'notes.txt', mimeType: 'text/plain', sizeBytes: 5 } }));
    await userEvent.click(screen.getByRole('button', { name: 'Agent' }));
    expect(screen.getByRole('textbox')).toHaveValue('Draft with attachment');
    expect(screen.getByRole('button', { name: 'Remove notes.txt' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'History' }));
    await userEvent.click(screen.getByRole('button', { name: /Saved conversation/ }));
    expect(screen.getByRole('heading', { name: 'Saved conversation' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Agent' }));
    await userEvent.click(screen.getByRole('button', { name: 'Agent' }));
    expect(screen.getByRole('heading', { name: 'Saved conversation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove notes.txt' })).toBeInTheDocument();
    expect(bootstrap).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(openConversation).toHaveBeenCalledWith('org', 'saved-chat');
  });
});

describe('Agent settings from Work types', () => {
  const ORG = '0b5f6c1e-8d2a-4c3b-9e7f-1a2b3c4d5e6f';
  const TYPE = '11111111-2222-4333-8444-555555555555';

  it('names the saved agent that answers and opens that agent in AI with Work types as the way back', async () => {
    const user = userEvent.setup();
    place.pathname = `/organizations/${ORG}/work/configuration`;
    place.search = `type=${TYPE}&tab=workflow`;
    bootstrap.mockResolvedValue({ ...success, identity: 'Operations Agent', agentId: 'agent-1' });
    render(<Harness organizationId={ORG} canManageAgent />);
    await user.click(screen.getByRole('button', { name: 'Agent' }));
    await screen.findByRole('textbox', { name: 'Message to the Agent' });
    await user.click(screen.getByRole('button', { name: 'Context' }));
    expect(await screen.findByText('Operations Agent')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Agent settings' });
    const href = new URL(link.getAttribute('href')!, 'https://x.invalid');
    expect(href.pathname).toBe(`/organizations/${ORG}/ai/agents/agent-1`);
    expect(href.searchParams.get('from')).toBe(`/organizations/${ORG}/work/configuration?type=${TYPE}&tab=workflow`);
  });

  it('offers no Agent settings to a member who cannot manage agents', async () => {
    const user = userEvent.setup();
    place.pathname = `/organizations/${ORG}/work/configuration`;
    bootstrap.mockResolvedValue({ ...success, identity: 'Operations Agent', agentId: 'agent-1' });
    render(<Harness organizationId={ORG} />);
    await user.click(screen.getByRole('button', { name: 'Agent' }));
    await screen.findByRole('textbox', { name: 'Message to the Agent' });
    await user.click(screen.getByRole('button', { name: 'Context' }));
    expect(await screen.findByText('Operations Agent')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Agent settings' })).not.toBeInTheDocument();
  });
});
