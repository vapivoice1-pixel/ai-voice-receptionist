import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import type { TranscriptLine } from './types';

export type CallStatus = 'idle' | 'live';

interface LiveCallState {
  status: CallStatus;
  callId: string | null;
  callerNumber: string | null;
  direction: 'inbound' | 'outbound' | null;
  startedAt: Date | null;
  transcript: TranscriptLine[];
}

const initial: LiveCallState = {
  status: 'idle',
  callId: null,
  callerNumber: null,
  direction: null,
  startedAt: null,
  transcript: [],
};

/**
 * Tracks the live call for this device and streams transcript lines from
 * Supabase Realtime. Works identically for inbound and outbound calls: the
 * webhook / simulator seed a calls row with status='in_progress', and the
 * takeover edge function reads control_url from that row for break-in.
 */
export function useLiveCall() {
  const [state, setState] = useState<LiveCallState>(initial);

  const startCall = (callerNumber: string, direction: 'inbound' | 'outbound') => {
    const callId = `sim-${Date.now()}`;
    const startedAt = new Date();
    setState({ status: 'live', callId, callerNumber, direction, startedAt, transcript: [] });
    void supabase
      .from('calls')
      .insert({
        call_id: callId,
        caller_number: callerNumber,
        started_at: startedAt.toISOString(),
        status: 'in_progress',
      })
      .then(({ error }) => {
        if (error) console.warn('Failed to seed call row:', error.message);
      });
    return callId;
  };

  const endCall = () => setState(initial);

  useEffect(() => {
    const callId = state.callId;
    if (!callId) return;

    void supabase
      .from('call_transcripts')
      .select('*')
      .eq('call_id', callId)
      .order('created_at', { ascending: true })
      .then(({ data }) => {
        if (data && data.length > 0) {
          setState((s) =>
            s.callId === callId ? { ...s, transcript: data as TranscriptLine[] } : s
          );
        }
      });

    const channel = supabase
      .channel(`transcript-${callId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'call_transcripts',
          filter: `call_id=eq.${callId}`,
        },
        (payload) => {
          const line = payload.new as TranscriptLine;
          setState((s) =>
            s.callId === callId ? { ...s, transcript: [...s.transcript, line] } : s
          );
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [state.callId]);

  return { ...state, startCall, endCall };
}

export function useLiveCallWatcher() {
  const [ringing, setRinging] = useState(false);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  useEffect(() => {
    const channel = supabase
      .channel('calls-watcher')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'calls',
          filter: 'status=eq.in_progress',
        },
        () => setRinging(true)
      )
      .subscribe();
    channelRef.current = channel;
    return () => {
      void supabase.removeChannel(channel);
    };
  }, []);

  const clearRinging = useCallback(() => setRinging(false), []);
  return { ringing, clearRinging };
}
