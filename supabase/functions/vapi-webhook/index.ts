// Vapi webhook: streams live transcripts, finalizes calls, saves summaries
// and appointments, and triggers Telnyx SMS alerts for missed/urgent calls.
import { createClient } from 'npm:@supabase/supabase-js@2.58.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
);

const TELNYX_API_BASE = 'https://api.telnyx.com/v2';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

async function sendTelnyxSms(to: string, from: string, text: string) {
  const key = Deno.env.get('TELNYX_API_KEY');
  if (!key || !to || !from) {
    console.warn('Telnyx SMS skipped: missing TELNYX_API_KEY, to, or from number');
    return;
  }
  try {
    const res = await fetch(`${TELNYX_API_BASE}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ to, from, text }),
    });
    if (!res.ok) {
      console.error('Telnyx SMS failed:', res.status, await res.text());
    }
  } catch (err) {
    console.error('Telnyx SMS error:', err);
  }
}

function classifyIntent(message: Record<string, unknown>): {
  intent: 'Booked' | 'New Lead' | 'Urgent' | 'Spam';
  missed: boolean;
} {
  const analysis = (message.analysis ?? {}) as Record<string, unknown>;
  const summaryData = (analysis.summaryData ?? {}) as Record<string, unknown>;
  const structured = (summaryData.structuredData ?? {}) as Record<string, unknown>;
  const success = analysis.successEvaluation;

  const textBlob = JSON.stringify({ summaryData, structured, analysis }).toLowerCase();

  if (
    structured.appointment_booked === true ||
    textBlob.includes('booked') ||
    textBlob.includes('appointment booked')
  ) {
    return { intent: 'Booked', missed: false };
  }
  if (textBlob.includes('urgent') || textBlob.includes('emergency')) {
    return { intent: 'Urgent', missed: false };
  }
  if (textBlob.includes('spam') || textBlob.includes('robocall') || textBlob.includes('telemarketer')) {
    return { intent: 'Spam', missed: false };
  }
  if (success === false || textBlob.includes('missed') || textBlob.includes('unanswered')) {
    return { intent: 'New Lead', missed: true };
  }
  return { intent: 'New Lead', missed: false };
}

function extractCallerNumber(message: Record<string, unknown>): string {
  const call = (message.call ?? {}) as Record<string, unknown>;
  const customer = (call.customer ?? {}) as Record<string, unknown>;
  return (
    (customer.number as string | undefined) ??
    (call.from as string | undefined) ??
    (message.from as string | undefined) ??
    'Unknown'
  );
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    const payload = await req.json();
    const message = (payload.message ?? payload) as Record<string, any>;
    const type = (message.type ?? payload.type ?? '') as string;
    const callId = (message.call?.id ?? message.callId ?? payload.call?.id) as string | undefined;

    if (!callId) {
      return json({ error: 'Missing call id' }, 400);
    }

    // --- status-update: call started / in progress -------------------------
    if (type === 'status-update') {
      const status = (message.status ?? '') as string;
      if (status === 'in-progress') {
        const { error } = await supabase.from('calls').upsert(
          {
            call_id: callId,
            caller_number: extractCallerNumber(message),
            started_at: new Date().toISOString(),
            status: 'in_progress',
            control_url:
              (message.call?.artifact?.controlUrl ??
                message.artifact?.controlUrl ??
                message.controlUrl ??
                null) as string | null,
          },
          { onConflict: 'call_id' }
        );
        if (error) throw error;
      } else if (status === 'ended' || status === 'completed') {
        const { error } = await supabase
          .from('calls')
          .update({ status: 'ended', ended_at: new Date().toISOString() })
          .eq('call_id', callId);
        if (error) throw error;
      }
      return json({ ok: true, handled: 'status-update' });
    }

    // --- transcript: stream live transcript lines --------------------------
    if (type === 'transcript') {
      const transcriptType = (message.transcriptType ?? '') as string;
      if (transcriptType !== 'final') {
        return json({ ok: true, skipped: 'partial transcript' });
      }
      const role = (message.role ?? '') as string;
      const text = (message.transcript ?? '').toString().trim();
      if (!text) return json({ ok: true, skipped: 'empty transcript' });

      const speaker = role === 'assistant' || role === 'ai' ? 'AI Agent' : 'Caller';
      const { error } = await supabase.from('call_transcripts').insert({
        call_id: callId,
        speaker,
        text,
      });
      if (error) throw error;
      return json({ ok: true, handled: 'transcript' });
    }

    // --- end-of-call-report: finalize call, summary, appointment, alerts ---
    if (type === 'end-of-call-report') {
      const call = (message.call ?? {}) as Record<string, any>;
      const analysis = (message.analysis ?? {}) as Record<string, unknown>;
      const { intent, missed } = classifyIntent(message);

      const durationMs = (message.durationMs ?? call.durationMs ?? 0) as number;
      const endedAt = message.endedAt ? new Date(message.endedAt as string) : new Date();
      const startedAt = message.startedAt
        ? new Date(message.startedAt as string)
        : new Date(endedAt.getTime() - durationMs);

      const summary = (analysis.summary ?? '') as string;
      const customer = (call.customer ?? {}) as Record<string, unknown>;

      const callRow = {
        call_id: callId,
        caller_name: (customer.name as string | undefined) ?? null,
        caller_number: extractCallerNumber(message),
        started_at: startedAt.toISOString(),
        ended_at: endedAt.toISOString(),
        duration_seconds: Math.round(durationMs / 1000),
        intent,
        summary,
        recording_url:
          (message.recordingUrl ?? message.artifact?.recordingUrl ?? null) as string | null,
        missed,
        status: 'ended',
        control_url: (message.artifact?.controlUrl ?? null) as string | null,
      };

      const { error: callError } = await supabase
        .from('calls')
        .upsert(callRow, { onConflict: 'call_id' });
      if (callError) throw callError;

      // Save appointment if the AI booked one
      const summaryData = (analysis.summaryData ?? {}) as Record<string, any>;
      const structured = (summaryData.structuredData ?? {}) as Record<string, any>;
      const apptTime = structured.appointment_time ?? structured.appointmentTime;
      if (structured.appointment_booked === true && apptTime) {
        const startsAt = new Date(apptTime);
        if (!Number.isNaN(startsAt.getTime())) {
          const { error: apptError } = await supabase.from('appointments').insert({
            call_id: callId,
            client_name:
              structured.customer_name ?? structured.customerName ?? callRow.caller_name ?? 'Unknown',
            client_phone: structured.customer_phone ?? structured.customerPhone ?? callRow.caller_number,
            service: structured.service ?? structured.reason ?? 'Appointment',
            starts_at: startsAt.toISOString(),
            status: 'Confirmed',
          });
          if (apptError) console.error('Appointment insert failed:', apptError);
        }
      }

      // Telnyx SMS alert to owner for missed/urgent calls (if auto-SMS enabled)
      if (missed || intent === 'Urgent') {
        const { data: settings } = await supabase
          .from('agent_settings')
          .select('owner_phone, telnyx_number, missed_call_sms')
          .limit(1)
          .maybeSingle();

        if (settings?.missed_call_sms && settings.owner_phone && settings.telnyx_number) {
          const alertText =
            intent === 'Urgent'
              ? `URGENT call from ${callRow.caller_number}: ${summary || 'See app for details.'}`
              : `Missed call from ${callRow.caller_number}. ${summary || 'AI agent took a message.'}`;
          await sendTelnyxSms(settings.owner_phone, settings.telnyx_number, alertText);
        }
      }

      return json({ ok: true, handled: 'end-of-call-report', intent, missed });
    }

    return json({ ok: true, ignored: type || 'unknown type' });
  } catch (err) {
    console.error('vapi-webhook error:', err);
    return json({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
  }
});
