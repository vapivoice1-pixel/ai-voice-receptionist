import { useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';

/**
 * Simulates a live call: seeds a calls row, streams scripted transcript lines
 * into call_transcripts (the Live Call tab picks them up via Realtime), then
 * finalizes the call with an AI summary and intent so it lands in the Inbox.
 */
export function useSimulateCall(
  startCall: (callerNumber: string, direction: 'inbound' | 'outbound') => string,
  status: string
) {
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [simulating, setSimulating] = useState(false);

  useEffect(() => {
    return () => {
      timers.current.forEach(clearTimeout);
    };
  }, []);

  const start = (direction: 'inbound' | 'outbound' = 'inbound') => {
    if (status === 'live' || simulating) return;
    setSimulating(true);
    const id = startCall(
      direction === 'inbound' ? '+1 (555) 012-3456' : '+1 (555) 987-6543',
      direction
    );
    const script: Array<{ delay: number; speaker: 'Caller' | 'AI Agent'; text: string }> =
      direction === 'inbound'
        ? [
            { delay: 800, speaker: 'Caller', text: 'Hi, I saw your shop online — do you have any openings this Friday?' },
            { delay: 2600, speaker: 'AI Agent', text: 'Thanks for calling! Yes, we have two openings Friday at 10 AM and 2 PM. Which works better for you?' },
            { delay: 4600, speaker: 'Caller', text: "2 PM works. It's for a brake inspection on my Honda Accord." },
            { delay: 6600, speaker: 'AI Agent', text: 'Perfect — you are booked Friday at 2 PM for a brake inspection. Can I get your name and number?' },
            { delay: 8600, speaker: 'Caller', text: 'Jordan Miller, 555-0142.' },
            { delay: 10800, speaker: 'AI Agent', text: 'All set, Jordan. We will see you Friday at 2 PM. Anything else I can help with?' },
            { delay: 12200, speaker: 'Caller', text: "No, that's it. Thanks!" },
            { delay: 13400, speaker: 'AI Agent', text: 'You are welcome. Have a great day!' },
          ]
        : [
            { delay: 800, speaker: 'AI Agent', text: 'Hi, this is your local shop following up on your last visit. Is now a good time?' },
            { delay: 2600, speaker: 'Caller', text: 'Sure, what is this about?' },
            { delay: 4600, speaker: 'AI Agent', text: 'We are calling to remind you about your upcoming appointment and see if the time still works for you.' },
            { delay: 6600, speaker: 'Caller', text: 'Yes, it still works. See you then!' },
            { delay: 8600, speaker: 'AI Agent', text: 'Wonderful — we will see you then. Have a great day!' },
          ];
    script.forEach(({ delay, speaker, text }) => {
      timers.current.push(
        setTimeout(() => {
          void supabase
            .from('call_transcripts')
            .insert({ call_id: id, speaker, text })
            .then(({ error }) => {
              if (error) console.warn('Transcript insert failed:', error.message);
            });
        }, delay)
      );
    });
    timers.current.push(
      setTimeout(() => {
        void supabase
          .from('calls')
          .update({
            status: 'ended',
            intent: 'Booked',
            summary:
              direction === 'inbound'
                ? 'Booked brake inspection for Friday 2 PM\nVehicle: Honda Accord\nCustomer: Jordan Miller, 555-0142'
                : 'Outbound follow-up: appointment confirmed\nCustomer: Jordan Miller\nOutcome: time works for caller',
            duration_seconds: 60,
            ended_at: new Date().toISOString(),
          })
          .eq('call_id', id)
          .then(({ error }) => {
            if (error) console.warn('Call close failed:', error.message);
          });
        setSimulating(false);
      }, direction === 'inbound' ? 15000 : 11000)
    );
  };

  return { simulating, start };
}
