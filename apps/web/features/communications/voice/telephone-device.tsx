'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { NavigationActivityContext } from '@/components/navigation/activity-context';
import { Device, type Call } from '@twilio/voice-sdk';
import { mintBrowserTokenAction } from '@/features/communications/voice/conference-actions';
import { matchDialerContact } from '@/features/communications/voice/actions';
import { normalizePhoneNumber } from '@/lib/phone';
import type { CallContact } from '@/lib/domain/reception/calls';

/**
 * The one Twilio `Device` this browser tab holds, and the state a dock reads to draw itself.
 *
 * **A context because the SDK is not.** `Device` is a single connection to the carrier that must
 * survive whichever page is on screen while a call is live; a component-local instance would be
 * torn down by the router the moment somebody navigated, hanging up on a customer to look at a
 * different tab. It is mounted by the organization layout, above every page of the business, and
 * `ActiveCallDock` draws from it.
 *
 * **What survives, and what does not.** Moving between pages keeps the call: the Device lives in
 * the layout, which Next does not unmount. A full reload, closing the tab or losing the network
 * does not: the browser's WebRTC connection is the agent's telephone, and it is gone with the page.
 * The call itself carries on at the carrier, so a customer is not dropped by a refresh, but nobody
 * from this business is on it until someone rejoins; the call's own page says so.
 *
 * **Placing calls and ringing here are separate.** The `Device` is created the first time it is
 * needed: to place a call (`prepare`) or to ring for incoming ones. Placing a call never registers
 * this browser for incoming calls. Ringing is the member's own choice for this browser and this
 * business (`ringHere`), kept between visits, and it only registers or unregisters the one
 * `Device`: turning it off during a conversation applies to the next incoming call and leaves the
 * current one up.
 *
 * **Verified against the real SDK only as far as a test can go.** The SDK's documented API is used
 * exactly as documented (`register`, `unregister`, `connect`, `Call.mute`, `Call.sendDigits`,
 * `Call.disconnect`, `tokenWillExpire`), but no browser here has been connected to a live carrier
 * with a microphone.
 */

/** This browser's telephone for placing and holding calls: not yet needed, starting, usable, or failed. */
export type DeviceStatus = 'offline' | 'connecting' | 'ready' | 'error';
/** Whether this browser rings for incoming calls, as the carrier has it, not as the switch was last set. */
export type RingState = 'off' | 'starting' | 'on' | 'error';

/** Where the member's choice to ring this browser is kept: per browser, per business. */
export const ringPreferenceKey = (organizationId: string) => `gildops.ring-here.${organizationId}`;

/**
 * The carrier SDK's errors in words a member can act on. Microphone faults are the ones a member can
 * fix themselves, so they say how; anything else keeps the SDK's own message.
 */
export function telephoneErrorMessage(cause: unknown): string {
  const code = typeof cause === 'object' && cause !== null && 'code' in cause ? Number((cause as { code: unknown }).code) : null;
  if (code === 31208 || code === 31401) return 'Microphone access needed. Allow the microphone for this site in your browser, then try again.';
  if (code === 31402) return 'No microphone could be used. Check one is connected and not in use, then try again.';
  return cause instanceof Error && cause.message ? cause.message : 'The browser phone could not connect. Check your connection and try again.';
}

export type ActiveCall = {
  status: 'ringing' | 'in_progress' | 'closed';
  direction: 'incoming' | 'outgoing';
  muted: boolean;
  /** When this telephone began the call: dialing started, or the incoming call arrived. Ringing is timed from here. */
  startedAt: number;
  /**
   * When the conversation began: the other person answered a placed call, or this person answered
   * an incoming one. Null while it is still ringing. Talk time is timed from here, never from
   * `startedAt`, and joining the room ahead of the other person does not set it.
   */
  answeredAt?: number | null;
  /** The business number a placed call rings from, as the server resolved it when the call was placed. */
  fromNumber?: string | null;
  /** The business call this telephone belongs to — null for an incoming call until it is answered and identified server-side. */
  callId: string | null;
  /** Who is on the other end: the contact's name once known, otherwise their number. Null for a caller who withheld it. */
  contactLabel: string | null;
  /** For an incoming call, the one contact whose number is calling. Null when nobody, or more than one contact, has it. */
  contact?: CallContact | null;
  /** The contact the call was placed to, when the number was theirs. Attribution belongs to the call, never to whichever list entry is highlighted. */
  customerId?: string | null;
};

/** The call this telephone was last on, kept after it ends so a presentation can offer what follows a call. */
export type EndedCall = {
  callId: string | null;
  contactLabel: string | null;
  customerId: string | null;
  direction: 'incoming' | 'outgoing';
  /** Seconds it rang before it was answered, or before it ended unanswered. */
  ringSeconds?: number;
  /** Seconds of conversation, from the answer to the end; null when nobody answered. */
  durationSeconds: number | null;
  fromNumber?: string | null;
};

type CallMeta = { callId: string; contactLabel: string; customerId?: string | null; fromNumber?: string | null };

export type TelephoneDeviceContextValue = {
  status: DeviceStatus;
  error: string | null;
  activeCall: ActiveCall | null;
  /** The last call this telephone left, until it is dismissed or another call starts. */
  ended?: EndedCall | null;
  dismissEnded?: () => void;
  /**
   * Told when the call's own record shows the other person answered, with that instant when it is
   * known. The first report stands; later ones change nothing.
   */
  noteAnswered?: (at?: number | null) => void;
  incoming: { accept: () => void; reject: () => void } | null;
  /** Resolves once this browser's telephone can place a call. Registers nothing for incoming calls. */
  prepare: () => Promise<void>;
  /** The member's choice to ring this browser for incoming calls. */
  ringHere: boolean;
  ringState: RingState;
  /** Applies to the next incoming call; a call in progress carries on either way. */
  setRingHere: (on: boolean) => void;
  connectToRoom: (room: string, meta: CallMeta) => Promise<void>;
  hangUp: () => void;
  toggleMute: () => void;
  sendDigits: (digits: string) => void;
};

/** Exported so a test can stand a fake telephone where the real one would be; nothing else provides it. */
export const TelephoneDeviceContext = createContext<TelephoneDeviceContextValue | null>(null);

export function useTelephoneDevice(): TelephoneDeviceContextValue {
  const value = useContext(TelephoneDeviceContext);
  if (!value) throw new Error('useTelephoneDevice must be used within a TelephoneDeviceProvider');
  return value;
}

export function TelephoneDeviceProvider({ organizationId, children }: { organizationId: string; children: ReactNode }) {
  const deviceRef = useRef<Device | null>(null);
  const creation = useRef<Promise<Device> | null>(null);
  const callRef = useRef<Call | null>(null);
  const [status, setStatus] = useState<DeviceStatus>('offline');
  const [ringHere, setRingHereState] = useState(false);
  const [ringState, setRingState] = useState<RingState>('off');
  const [error, setError] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const [ended, setEnded] = useState<EndedCall | null>(null);
  const [incomingCall, setIncomingCall] = useState<Call | null>(null);
  // The handlers below outlive the render that attached them, so they read the call from here.
  const current = useRef<ActiveCall | null>(null);
  const update = useCallback((change: ActiveCall | null | ((previous: ActiveCall | null) => ActiveCall | null)) => {
    current.current = typeof change === 'function' ? change(current.current) : change;
    setActiveCall(current.current);
  }, []);
  const dismissEnded = useCallback(() => setEnded(null), []);
  const noteAnswered = useCallback((at?: number | null) => {
    update((prev) => {
      if (!prev || prev.answeredAt != null) return prev;
      const now = Date.now();
      // The instant comes from the server's clock; it is kept inside this call's own span here.
      return { ...prev, answeredAt: Math.min(now, Math.max(prev.startedAt, at ?? now)) };
    });
  }, [update]);

  const attachCallHandlers = useCallback(
    (call: Call, direction: 'incoming' | 'outgoing', meta?: CallMeta) => {
      callRef.current = call;
      setEnded(null);
      update({
        status: 'ringing',
        direction,
        muted: false,
        startedAt: Date.now(),
        answeredAt: null,
        fromNumber: meta?.fromNumber ?? null,
        callId: meta?.callId ?? null,
        contactLabel: meta?.contactLabel ?? null,
        customerId: meta?.customerId ?? null,
      });

      // Accepting an incoming call is the answer. For a placed call it only means this telephone
      // joined the room; the other person answering is reported through `noteAnswered`.
      call.on('accept', () => update((prev) => (prev ? { ...prev, status: 'in_progress', answeredAt: direction === 'incoming' ? Date.now() : prev.answeredAt ?? null } : prev)));
      call.on('disconnect', () => {
        setIncomingCall((waiting) => (waiting === call ? null : waiting));
        const last = current.current;
        callRef.current = null;
        update(null);
        if (last) {
          const now = Date.now();
          const answeredAt = last.answeredAt ?? null;
          setEnded({
            callId: last.callId,
            contactLabel: last.contactLabel,
            customerId: last.customerId ?? null,
            direction: last.direction,
            ringSeconds: Math.max(0, Math.round(((answeredAt ?? now) - last.startedAt) / 1000)),
            durationSeconds: answeredAt === null ? null : Math.max(0, Math.round((now - answeredAt) / 1000)),
            fromNumber: last.fromNumber ?? null,
          });
        }
      });
      // The caller gave up, or somebody else answered: nothing is left here to answer.
      call.on('cancel', () => {
        setIncomingCall((waiting) => (waiting === call ? null : waiting));
        callRef.current = null;
        update(null);
      });
      call.on('error', (callError) => setError(telephoneErrorMessage(callError)));
      call.on('mute', (isMuted) => update((prev) => (prev ? { ...prev, muted: isMuted } : prev)));
    },
    [update],
  );

  /**
   * The one `Device`, created on first need with a freshly minted token. It can place calls as soon
   * as it exists; ringing for incoming calls is a separate registration (`setRingHere`).
   */
  const ensureDevice = useCallback((): Promise<Device> => {
    if (creation.current) return creation.current;

    const attempt = (async () => {
      setStatus('connecting');
      setError(null);

      const result = await mintBrowserTokenAction(organizationId);
      if (!result.ok) {
        setStatus('error');
        setError(result.error);
        throw new Error(result.error);
      }

      const device = new Device(result.data.token, { logLevel: 'error' });
      deviceRef.current = device;
      device.on('registered', () => { setStatus('ready'); setRingState('on'); });
      device.on('unregistered', () => setRingState('off'));
      device.on('error', (deviceError) => {
        setStatus('error');
        setError(telephoneErrorMessage(deviceError));
      });
      device.on('tokenWillExpire', async () => {
        const refreshed = await mintBrowserTokenAction(organizationId);
        if (refreshed.ok) device.updateToken(refreshed.data.token);
      });
      device.on('incoming', (call) => {
        setIncomingCall(call);
        attachCallHandlers(call, 'incoming');
        // A withheld number arrives as a word or a placeholder, which is no number to show or match.
        const from = normalizePhoneNumber(call.parameters?.From ?? '');
        if (!from) return;
        update((prev) => (prev ? { ...prev, contactLabel: from } : prev));
        void matchDialerContact(organizationId, from).then((match) => {
          if (match.state !== 'matched' || callRef.current !== call) return;
          update((prev) => (prev ? { ...prev, contactLabel: match.contact.name, customerId: match.contact.id, contact: match.contact } : prev));
        }).catch(() => undefined);
      });
      setStatus('ready');
      return device;
    })();

    creation.current = attempt;
    // A failed attempt must not be remembered, or the telephone could never be retried.
    attempt.catch(() => { creation.current = null; });
    return attempt;
  }, [organizationId, attachCallHandlers, update]);

  const prepare = useCallback(async () => { await ensureDevice(); }, [ensureDevice]);

  // What the member last asked for, read by a registration that finishes after they changed their mind.
  const wantRing = useRef(false);
  const applyRing = useCallback(async (on: boolean) => {
    wantRing.current = on;
    if (!on) {
      setRingState('off');
      const device = deviceRef.current;
      // Unregistering stops the next incoming call; a call already on this telephone carries on.
      if (device) await Promise.resolve().then(() => device.unregister()).catch(() => undefined);
      return;
    }
    setRingState('starting');
    try {
      const device = await ensureDevice();
      await Promise.race([
        device.register(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('This browser could not be set to ring. Check your connection and try again.')), 15_000)),
      ]);
      if (!wantRing.current) {
        await Promise.resolve().then(() => device.unregister()).catch(() => undefined);
        setRingState('off');
        return;
      }
      setStatus('ready');
      setRingState('on');
    } catch (cause) {
      if (!wantRing.current) return;
      setRingState('error');
      setError(telephoneErrorMessage(cause));
    }
  }, [ensureDevice]);

  const setRingHere = useCallback((on: boolean) => {
    setRingHereState(on);
    try {
      if (on) window.localStorage.setItem(ringPreferenceKey(organizationId), '1');
      else window.localStorage.removeItem(ringPreferenceKey(organizationId));
    } catch { /* Storage refused (private mode): the choice lasts for this visit. */ }
    void applyRing(on);
  }, [organizationId, applyRing]);

  // A member who chose to ring this browser keeps ringing on their next visit, without asking again.
  useEffect(() => {
    let stored = false;
    try { stored = window.localStorage.getItem(ringPreferenceKey(organizationId)) === '1'; } catch { stored = false; }
    if (!stored) return;
    const start = setTimeout(() => { setRingHereState(true); void applyRing(true); }, 0);
    return () => clearTimeout(start);
  }, [organizationId, applyRing]);

  useEffect(() => () => {
    deviceRef.current?.destroy();
    deviceRef.current = null;
    creation.current = null;
  }, []);

  /**
   * Joins the room `placeCall` already created and rang the customer into. `Conference` is the
   * one parameter `apps/api/api/webhooks/twilio/voice/outbound.py` reads — everything else about who this call is stays on the
   * `calls`/`call_participants` rows this room already names.
   */
  const connectToRoom = useCallback(
    async (room: string, meta: CallMeta) => {
      const device = await ensureDevice();
      const call = await device.connect({ params: { Conference: room } }).catch((cause: unknown) => { throw new Error(telephoneErrorMessage(cause)); });
      attachCallHandlers(call, 'outgoing', meta);
    },
    [ensureDevice, attachCallHandlers],
  );

  const hangUp = useCallback(() => {
    callRef.current?.disconnect();
  }, []);

  const toggleMute = useCallback(() => {
    const call = callRef.current;
    if (!call) return;
    call.mute(!call.isMuted());
  }, []);

  const sendDigits = useCallback((digits: string) => {
    callRef.current?.sendDigits(digits);
  }, []);

  const incoming = incomingCall
    ? {
        accept: () => {
          incomingCall.accept();
          setIncomingCall(null);
        },
        reject: () => {
          incomingCall.reject();
          setIncomingCall(null);
          callRef.current = null;
          update(null);
        },
      }
    : null;

  return (
    <TelephoneDeviceContext.Provider
      value={{ status, error, activeCall, ended, dismissEnded, noteAnswered, incoming, prepare, ringHere, ringState, setRingHere, connectToRoom, hangUp, toggleMute, sendDigits }}
    >
      <NavigationActivityContext.Provider value={!!activeCall || !!incomingCall}>{children}</NavigationActivityContext.Provider>
    </TelephoneDeviceContext.Provider>
  );
}
