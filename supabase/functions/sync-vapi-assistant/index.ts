// deno-lint-ignore-file no-explicit-any
import { createClient } from 'npm:@supabase/supabase-js@2.58.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

const SETTINGS_ID = '00000000-0000-0000-0000-000000000001';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const vapiApiKey = Deno.env.get('VAPI_API_KEY');
    if (!vapiApiKey) {
      return json({ ok: false, error: 'VAPI_API_KEY is not configured.' }, 500);
    }

    const body = await req.json().catch(() => ({}));
    const mode: 'inbound' | 'outbound' | 'both' = body?.mode ?? 'both';

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    const { data: settingsRow, error: settingsErr } = await supabase
      .from('agent_settings')
      .select('*')
      .eq('id', SETTINGS_ID)
      .maybeSingle();
    if (settingsErr || !settingsRow) {
      return json({ ok: false, error: settingsErr?.message ?? 'No agent_settings row found.' }, 500);
    }

    const s = settingsRow as any;
    const wrappers: Array<'inbound' | 'outbound'> =
      mode === 'both' ? ['inbound', 'outbound'] : [mode];
    const results: Record<string, unknown> = {};

    for (const wrapper of wrappers) {
      const cfg: any = { ...((wrapper === 'inbound' ? s.inbound_config : s.outbound_config) ?? {}) };
      if (!cfg.greeting && s.first_message) cfg.greeting = s.first_message;
      if (!cfg.greeting && s.greeting) cfg.greeting = s.greeting;

      const businessName = s.business_name || 'the business';
      const greeting = cfg.greeting || 'Thanks for calling! How can I help you today?';
      const systemPrompt =
        cfg.systemPrompt ||
        `You are the friendly AI receptionist for ${businessName}. Answer questions, book appointments, and collect the caller's name, number, and reason. Be concise and confirm details back before finishing.`;

      const waitsForUser = s.speaks_first === false || s.speaks_first === 'assistant-waits-for-user';

      const variableNames: string[] = (cfg.variables ?? []).map((v: any) => v.key);
      const assistant: Record<string, unknown> = {
        name: `${businessName} — ${wrapper === 'inbound' ? 'Inbound Receptionist' : 'Outbound Agent'}`,
        firstMessage: greeting,
        firstMessageMode: waitsForUser ? 'assistant-waits-for-user' : 'assistant-speaks-first',
        firstMessageInterruptionsEnabled: s.first_message_interruptions_enabled ?? true,
        voice: {
          provider: cfg.voice_provider || '11labs',
          voiceId: cfg.voice_id || 'sarah',
        },
        transcriber: {
          provider: cfg.transcriber_provider || 'deepgram',
          model: cfg.transcriber_model || 'nova-2',
          language: 'en-US',
        },
        model: {
          provider: cfg.llm_provider || 'openai',
          model: cfg.llm_model || 'gpt-4o-mini',
          temperature: 0.5,
          messages: [
            {
              role: 'system',
              content: [
                systemPrompt,
                `Business name: ${businessName}`,
                `Business hours: ${s.business_hours || 'Not specified'}`,
                wrapper === 'inbound'
                  ? `Booking rules: ${cfg.booking_rules || 'Book during business hours, 30-minute slots.'}`
                  : `This agent also places follow-up calls: confirm identity, state the reason, and keep it short.`,
                `Knowledge notes: ${s.knowledge_notes || s.knowledge || 'None'}`,
                `Knowledge website: ${s.knowledge_website || 'None'}`,
                `Owner break-in number (transfer if caller insists on a human): ${s.owner_phone || 'Not set'}`,
                variableNames.length
                  ? `Dynamic variables available: ${variableNames.map((k) => `{{${k}}}`).join(', ')}`
                  : '',
              ]
                .filter(Boolean)
                .join('\n'),
            },
            {
              role: 'system',
              content:
                'Dynamic variables in double curly braces are resolved at call time. If a variable value is missing, ask the caller naturally instead of reading the placeholder aloud.',
            },
          ],
        },
        analysisPlan: {
          summaryPlan: {
            enabled: true,
            messages: [
              {
                role: 'system',
                content:
                  'Write 3 short bullet points (max 12 words each) covering intent, outcome, and any follow-up needed.',
              },
            ],
          },
          structuredDataPlan: {
            enabled: true,
            schema: {
              type: 'object',
              properties: {
                appointment_booked: { type: 'boolean' },
                appointment_time: { type: 'string' },
                service_type: { type: 'string' },
              },
            },
            messages: [
              {
                role: 'system',
                content:
                  'Extract whether an appointment was booked, its date/time in ISO 8601, and the service type. Use null when unknown.',
              },
            ],
          },
          successEvaluationPlan: { enabled: false },
        },
      };

      if (wrapper === 'outbound') {
        assistant.voicemailDetectionEnabled = cfg.voicemail_detection ?? true;
        if ((cfg.voicemail_detection ?? true) && cfg.voicemail_action === 'leave_message' && cfg.voicemail_message) {
          assistant.voicemailMessage = cfg.voicemail_message;
        }
      }

      const existingId: string | undefined = cfg.assistant_id;
      const url = existingId
        ? `https://api.vapi.ai/assistant/${existingId}`
        : 'https://api.vapi.ai/assistant';

      const vapiRes = await fetch(url, {
        method: existingId ? 'PATCH' : 'POST',
        headers: {
          Authorization: `Bearer ${vapiApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(assistant),
      });
      const vapiData = await vapiRes.json().catch(() => null);
      if (!vapiRes.ok) {
        results[wrapper] = {
          ok: false,
          status: vapiRes.status,
          error: vapiData?.message ?? vapiData?.error ?? 'Vapi API error',
        };
        continue;
      }

      cfg.assistant_id = vapiData.id;
      const { error: updateErr } = await supabase
        .from('agent_settings')
        .update(wrapper === 'inbound' ? { inbound_config: cfg } : { outbound_config: cfg })
        .eq('id', SETTINGS_ID);
      if (updateErr) {
        results[wrapper] = { ok: true, assistant_id: vapiData.id, warning: updateErr.message };
      } else {
        results[wrapper] = { ok: true, assistant_id: vapiData.id };
      }
    }

    return json({ ok: true, mode, results });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
