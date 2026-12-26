// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PagePanel, WorkspaceRailProvider } from '@/components/panels/workspace-right-rail';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Agent } from '@/lib/domain/ai/agents';
import type { Voice, VoiceReadiness } from '@/lib/domain/ai/voice';

/**
 * Choosing a voice and talking to a draft, with the provider's library and the API both replaced. No
 * audio, microphone or network is real here: what is held is what a person sees and what is let go.
 */
const api = vi.hoisted(() => ({ listVoices: vi.fn(), readChosenVoice: vi.fn(), beginVoiceTest: vi.fn(), finishVoiceTest: vi.fn(), readVoiceReadiness: vi.fn() }));
vi.mock('@/features/ai/voice-actions', () => api);
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/organizations/org/ai/agents/agent',
}));

type Callbacks = Record<'onConnect' | 'onDisconnect' | 'onError' | 'onMessage', (value: unknown) => void>;
const sdk = vi.hoisted(() => ({ callbacks: {} as unknown, startSession: vi.fn(), endSession: vi.fn(), released: vi.fn(), isSpeaking: false }));
vi.mock('@elevenlabs/react', async () => {
  const { useEffect } = await import('react');
  return {
    ConversationProvider: ({ children }: { children: React.ReactNode }) => {
      useEffect(() => () => sdk.released(), []);
      return children;
    },
    useConversation: (callbacks: unknown) => {
      sdk.callbacks = callbacks;
      return { startSession: sdk.startSession, endSession: sdk.endSession, isSpeaking: sdk.isSpeaking };
    },
  };
});

const { VoiceBrowser, VoiceSection, useVoiceSample } = await import('@/features/ai/voice-section');
const { VoiceConversation } = await import('@/features/ai/voice-conversation');

const READY: VoiceReadiness = { state: 'ready', detail: null, browse: true, ownVoices: false, settings: ['stability'], languages: ['en', 'fr-CA', 'es'], monthlySeconds: 3600, usedSeconds: 60 };
const voice = (id: string, name: string, previewUrl: string | null = `https://audio.test/${id}.mp3`): Voice => ({ id, name, description: '', traits: ['female'], languages: ['en'], previewUrl });
const agent = { id: 'agent', name: 'Alex', instructions: 'Answer.', draft_number: 3, configuration: { channel: 'voice', voice: { voiceId: 'v1', voiceName: 'Sarah', greeting: 'Hello', maxTestSeconds: 180 } } } as unknown as Agent;

class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  dataset: Record<string, string> = {};
  playing = false;
  constructor(readonly src: string) { super(); FakeAudio.all.push(this); }
  play() { this.playing = true; return Promise.resolve(); }
  pause() { this.playing = false; }
}
const audible = () => FakeAudio.all.filter((audio) => audio.playing).map((audio) => audio.src);

const stopTrack = vi.fn();
const getUserMedia = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  FakeAudio.all = [];
  sdk.isSpeaking = false;
  vi.stubGlobal('Audio', FakeAudio);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  window.matchMedia = vi.fn().mockImplementation((media: string) => ({ matches: false, media, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Element.prototype.scrollIntoView = vi.fn();
  Element.prototype.hasPointerCapture = () => false;
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: stopTrack }] });
  api.finishVoiceTest.mockResolvedValue({ data: { settled: true, reportedSeconds: 42 } });
  api.beginVoiceTest.mockImplementation(async (_: string, input: { testId: string; draft: number }) => ({ data: { testId: input.testId, token: 'short-lived', draft: input.draft, maxSeconds: 180 } }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function Browser({ onChoose = vi.fn(), chosen }: { onChoose?: (voice: Voice) => void; chosen?: string }) {
  return <VoiceBrowser organizationId="org" ownVoices={false} chosen={chosen} sample={useVoiceSample()} onChoose={onChoose} />;
}

describe('the voice browser', () => {
  it('searches, pages and chooses, and never offers voices that are not this business’s', async () => {
    const user = userEvent.setup();
    const onChoose = vi.fn();
    api.listVoices.mockResolvedValueOnce({ data: { voices: [voice('v1', 'Sarah')], nextCursor: 'more' } });
    render(<Browser onChoose={onChoose} chosen="v1" />);
    expect(await screen.findByText('Sarah')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sarah is chosen' })).toBeDisabled();

    api.listVoices.mockResolvedValueOnce({ data: { voices: [voice('v2', 'Roger')], nextCursor: null } });
    await user.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Roger')).toBeInTheDocument();
    expect(screen.getByText('Sarah')).toBeInTheDocument();
    expect(api.listVoices).toHaveBeenLastCalledWith('org', { collection: 'standard', cursor: 'more' });

    api.listVoices.mockResolvedValueOnce({ data: { voices: [voice('v3', 'Alice')], nextCursor: null } });
    await user.type(screen.getByRole('searchbox', { name: 'Search voices' }), 'alice{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Choose Alice' }));
    expect(api.listVoices).toHaveBeenLastCalledWith('org', { collection: 'standard', search: 'alice' });
    expect(onChoose).toHaveBeenCalledWith(expect.objectContaining({ id: 'v3' }));

    await user.click(screen.getByRole('combobox', { name: 'Collection' }));
    expect(await screen.findByRole('option', { name: 'Shared library' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Your own voices' })).toBeNull();
  });

  it('plays one sample at a time and stops when it goes away', async () => {
    const user = userEvent.setup();
    api.listVoices.mockResolvedValue({ data: { voices: [voice('v1', 'Sarah'), voice('v2', 'Roger'), voice('v3', 'Quiet', null)], nextCursor: null } });
    const view = render(<Browser />);
    await user.click(await screen.findByRole('button', { name: 'Play Sarah' }));
    expect(audible()).toEqual(['https://audio.test/v1.mp3']);
    await user.click(screen.getByRole('button', { name: 'Play Roger' }));
    expect(audible()).toEqual(['https://audio.test/v2.mp3']);
    await user.click(screen.getByRole('button', { name: 'Stop Roger' }));
    expect(audible()).toEqual([]);
    expect(screen.getByRole('button', { name: 'Play Quiet' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Play Sarah' }));
    view.unmount();
    expect(audible()).toEqual([]);
  });

  it('says when nothing matches and when voices could not be read', async () => {
    const user = userEvent.setup();
    api.listVoices.mockResolvedValueOnce({ error: 'Voice is busy right now. Try again in a minute.', code: 'api.busy' });
    render(<Browser />);
    expect(await screen.findByText('Voice is busy right now. Try again in a minute.')).toBeInTheDocument();
    api.listVoices.mockResolvedValueOnce({ data: { voices: [], nextCursor: null } });
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No voices match.')).toBeInTheDocument();
  });
});

describe('the saved voice', () => {
  const section = (readiness: VoiceReadiness, mayConfigurePlatform = false) => (
    <TooltipProvider><WorkspaceRailProvider>
      <VoiceSection organizationId="org" config={agent.configuration as never} readiness={readiness} canManage mayConfigurePlatform={mayConfigurePlatform} browsing={false} onBrowsingChange={vi.fn()} onChange={vi.fn()} />
      <PagePanel />
    </WorkspaceRailProvider></TooltipProvider>
  );

  it('is said to be gone rather than replaced', async () => {
    api.readChosenVoice.mockResolvedValue({ data: null });
    render(section(READY));
    expect(await screen.findByText('This voice is no longer available. Choose another.')).toBeInTheDocument();
    expect(screen.getByText('Sarah')).toBeInTheDocument();
  });

  it('shows only the settings the model takes', async () => {
    api.readChosenVoice.mockResolvedValue({ data: voice('v1', 'Sarah') });
    render(section(READY));
    expect(await screen.findByRole('slider', { name: 'Stability' })).toBeInTheDocument();
    expect(screen.queryByRole('slider', { name: 'Speed' })).toBeNull();
  });

  it('names what is missing, and links only the person who can fix it', () => {
    const missing: VoiceReadiness = { ...READY, state: 'not_configured', detail: 'Voice is not set up yet. GildOps needs to connect it.', browse: false, settings: [], languages: [] };
    const view = render(section(missing));
    expect(screen.getByText(missing.detail!)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change voice' })).toBeDisabled();
    expect(screen.queryByRole('link')).toBeNull();
    view.unmount();
    render(section(missing, true));
    expect(screen.getByRole('link', { name: 'Set it up in AI answering' })).toHaveAttribute('href', expect.stringContaining('/administration/ai-runtime'));
  });
});

describe('a live test', () => {
  const on = () => sdk.callbacks as Callbacks;
  const conversation = (props: Partial<Parameters<typeof VoiceConversation>[0]> = {}) => (
    <VoiceConversation organizationId="org" agent={agent} saved={agent.configuration as never} dirty={false} readiness={READY} administrationHref={null} onFinished={vi.fn()} {...props} />
  );
  async function connected(user = userEvent.setup()) {
    await user.click(screen.getByRole('button', { name: /Start/ }));
    await waitFor(() => expect(sdk.startSession).toHaveBeenCalled());
    act(() => on().onConnect({ conversationId: 'c' }));
    return user;
  }

  it('starts nothing by itself, then connects with the short-lived token and ends on request', async () => {
    render(conversation());
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(api.beginVoiceTest).not.toHaveBeenCalled();
    expect(screen.getByText('Ready')).toBeInTheDocument();

    const user = await connected();
    expect(api.beginVoiceTest).toHaveBeenCalledWith('org', { agentId: 'agent', draft: 3, testId: expect.any(String) });
    expect(sdk.startSession).toHaveBeenCalledWith({ conversationToken: 'short-lived', connectionType: 'webrtc' });
    expect(stopTrack).toHaveBeenCalled();
    expect(screen.getByText('Listening')).toBeInTheDocument();

    sdk.isSpeaking = true;
    act(() => on().onMessage({ message: 'Thanks for calling.', role: 'agent' }));
    act(() => on().onMessage({ message: 'I need a quote.', role: 'user' }));
    expect(screen.getByText('Speaking')).toBeInTheDocument();
    expect(within(screen.getByRole('list')).getAllByRole('listitem').map((item) => item.textContent)).toEqual(['Alex: Thanks for calling.', 'You: I need a quote.']);

    await user.click(screen.getByRole('button', { name: 'Mute' }));
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'End test' }));
    expect(sdk.endSession).toHaveBeenCalled();
    expect(screen.getByText('Ended')).toBeInTheDocument();
    expect(await screen.findByText('Reported length 0:42.')).toBeInTheDocument();
  });

  it('explains a refused microphone and spends nothing', async () => {
    getUserMedia.mockRejectedValue(new DOMException('no', 'NotAllowedError'));
    render(conversation());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The microphone is blocked.');
    expect(api.beginVoiceTest).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('shows the API’s refusal, a failed start and a lost connection, each once', async () => {
    const user = userEvent.setup();
    api.beginVoiceTest.mockResolvedValueOnce({ error: 'Voice is busy right now. Try again in a minute.', code: 'api.busy' });
    render(conversation());
    await user.click(screen.getByRole('button', { name: 'Start test' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Voice is busy right now.');
    expect(sdk.startSession).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sdk.startSession).toHaveBeenCalledTimes(1));
    act(() => on().onError('could not connect'));
    expect(screen.getByText('Failed')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sdk.startSession).toHaveBeenCalledTimes(2));
    act(() => on().onConnect({ conversationId: 'c' }));
    act(() => on().onDisconnect({ reason: 'error', message: 'lost', context: { type: 'close' } }));
    expect(screen.getByText('Disconnected')).toBeInTheDocument();
    act(() => on().onDisconnect({ reason: 'user' }));
    expect(screen.getByText('Disconnected')).toBeInTheDocument();
  });

  it('ends the conversation and reports it when the drawer closes', async () => {
    const view = render(conversation());
    await connected();
    view.unmount();
    expect(sdk.released).toHaveBeenCalled();
    expect(api.finishVoiceTest).toHaveBeenCalledTimes(1);
  });

  it('never starts a conversation prepared for a drawer that has since closed', async () => {
    let answer: (value: unknown) => void = () => {};
    api.beginVoiceTest.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const view = render(conversation());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Start test' }));
    await waitFor(() => expect(api.beginVoiceTest).toHaveBeenCalled());
    view.unmount();
    await act(async () => { answer({ data: { testId: 't', token: 'short-lived', draft: 3, maxSeconds: 180 } }); });
    expect(sdk.startSession).not.toHaveBeenCalled();
    expect(api.finishVoiceTest).toHaveBeenCalledTimes(1);
  });

  it('says which draft is running and restarts with a newer one', async () => {
    const view = render(conversation());
    const user = await connected();
    view.rerender(conversation({ agent: { ...agent, draft_number: 4 } as Agent }));
    expect(screen.getByText('Draft 4 is saved. This conversation still uses draft 3.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Restart with draft 4' }));
    await waitFor(() => expect(api.beginVoiceTest).toHaveBeenLastCalledWith('org', expect.objectContaining({ draft: 4 })));
    // The first conversation reporting its own end must not end the second.
    await waitFor(() => expect(sdk.startSession).toHaveBeenCalledTimes(2));
    act(() => on().onConnect({ conversationId: 'c2' }));
    expect(screen.getByText('Listening')).toBeInTheDocument();
  });

  it('stops at the limit even if the provider’s own ending never arrives', async () => {
    vi.useFakeTimers();
    render(conversation());
    await act(async () => { screen.getByRole('button', { name: 'Start test' }).click(); await vi.advanceTimersByTimeAsync(0); });
    act(() => on().onConnect({ conversationId: 'c' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(186_000); });
    expect(screen.getByText('Ended')).toBeInTheDocument();
  });

  it('will not run what is unsaved, incomplete or unavailable', () => {
    const view = render(conversation({ dirty: true }));
    expect(screen.getByText('Save the draft. A test uses only what is saved.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start test' })).toBeDisabled();
    view.rerender(conversation({ readiness: { ...READY, state: 'limit_reached', detail: 'This month’s voice testing time is used up.' } }));
    expect(screen.getByText('This month’s voice testing time is used up.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start test' })).toBeDisabled();
  });
});
