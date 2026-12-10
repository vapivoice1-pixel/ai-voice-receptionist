import { useCallback, useState } from 'react';
import { supabase, SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase';

export type TakeoverStatus = 'idle' | 'sending' | 'success' | 'error';

/**
 * Break-In / Take-Over: asks the `takeover` edge function to bridge the live
 * caller to the owner's phone. Works for inbound and outbound calls alike —
 * the edge function reads the call's Vapi control URL from the calls table.
 */
export function useTakeover(callId: string | null) {
  const [takeoverStatus, setTakeoverStatus] = useState<TakeoverStatus>('idle');
  const [takeoverMessage, setTakeoverMessage] = useState('');

  const breakIn = useCallback(
    async (ownerPhone: string | null) => {
      if (!callId) {
        setTakeoverStatus('error');
        setTakeoverMessage('No live call to take over.');
        return;
      }
      if (!ownerPhone || ownerPhone.trim().length === 0) {
        setTakeoverStatus('error');
        setTakeoverMessage('Set your Break-In phone number in Agent Setup first.');
        return;
      }
      setTakeoverStatus('sending');
      setTakeoverMessage('Bridging caller to your phone…');
      try {
        const response = await fetch(`${SUPABASE_URL}/functions/v1/takeover`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
          },
          body: JSON.stringify({
            call_id: callId,
            control_url: null,
            owner_phone: ownerPhone.trim(),
          }),
        });
        const body = (await response.json().catch(() => null)) as
          | { ok?: boolean; error?: string; message?: string }
          | null;
        if (!response.ok || !body || body.ok !== true) {
          throw new Error(body?.error ?? `Takeover request failed (${response.status})`);
        }
        setTakeoverStatus('success');
        setTakeoverMessage(body.message ?? 'You are connected to the caller.');
      } catch (err) {
        setTakeoverStatus('error');
        setTakeoverMessage(
          err instanceof Error ? err.message : 'Takeover failed. Try again.'
        );
      }
    },
    [callId]
  );

  return { takeoverStatus, takeoverMessage, breakIn };
}
