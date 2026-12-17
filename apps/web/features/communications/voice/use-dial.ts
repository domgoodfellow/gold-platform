'use client';

import { useState } from 'react';
import { requirePhoneNumber } from '@/lib/phone';
import { dialAction, endCallAction } from '@/features/communications/voice/conference-actions';
import { useTelephoneDevice } from './telephone-device';

/**
 * Place a call from this browser: ask the server to ring the number into a room, then join this
 * telephone to the same room. One path for every screen that dials, so a call placed from the Calls
 * workspace and one placed from a customer behave identically.
 *
 * **If the second half fails the first is undone.** A browser that cannot get a microphone, or loses
 * the connection, after the customer's telephone is already ringing would leave a person answering
 * to silence. The call is hung up and the reason shown.
 */
export function useDial(organizationId: string) {
  const device = useTelephoneDevice();
  const [dialing, setDialing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dial = async (input: {
    toNumber: string;
    contactLabel: string;
    customerId?: string | null;
    phoneNumberId?: string | null;
    /** The call list entry this call is placed for, recorded on the call as an attempt at it. */
    callTaskId?: string | null;
  }): Promise<boolean> => {
    setDialing(true);
    setError(null);
    try {
      const toNumber = requirePhoneNumber(input.toNumber);
      // Ready to place a call; whether this browser also rings for incoming calls is the member's own choice.
      await device.prepare();
      const placed = await dialAction(organizationId, {
        customerId: input.customerId,
        toNumber,
        phoneNumberId: input.phoneNumberId,
        callTaskId: input.callTaskId,
      });
      if (!placed.ok) {
        setError(placed.error);
        return false;
      }
      try {
        await device.connectToRoom(placed.data.room, { callId: placed.data.callId, contactLabel: input.contactLabel, customerId: input.customerId ?? null, fromNumber: placed.data.fromNumber });
      } catch (cause) {
        await endCallAction(organizationId, { callId: placed.data.callId });
        throw cause;
      }
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not place that call.');
      return false;
    } finally {
      setDialing(false);
    }
  };

  return { dial, dialing, error };
}
