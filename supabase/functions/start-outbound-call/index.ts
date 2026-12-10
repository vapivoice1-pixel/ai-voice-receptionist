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
    const phoneNumber: string = (body?.phone_number ?? '').replace(/[^+\d]/g, '');
    if (!phoneNumber || phoneNumber.length < 7) {
      return json({ ok: false, error: 'A valid phone_number is required.' }, 400);
    }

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
    const cfg: any = { ...(s.outbound_config ?? {}) };

    const assistantId: string | undefined = cfg.assistant_id;
    const phoneNumberId: string | undefined = body?.telnyx_phone_number_id ?? s.telnyx_phone_number_id ?? undefined;
    if (!phoneNumberId) {
      return json(
        { ok: false, error: 'No Telnyx phone number ID set — add it in Agent Setup under Business & Numbers.' },
        400,
      );
    }

    const dynamicVariables: Record<string, string> = body?.dynamic_variables ?? {};
    for (const v of cfg.variables ?? []) {
      if (v?.key && !(v.key in dynamicVariables) && v.fallback) {
        dynamicVariables[v.key] = String(v.fallback);
      }
    }
    dynamicVariables.business_name = dynamicVariables.business_name || s.business_name || '';

    const payload: Record<string, unknown> = {
      phoneNumberId,
      customer: { number: phoneNumber },
      assistantId,
    };

    // Assistant may not be synced yet — inline its config as an override instead
    if (!assistantId) {
      const greeting = cfg.greeting || s.first_message || s.greeting || `Hi, this is ${s.business_name || 'our office'} calling — do you have a moment?`;
      payload.assistant = {
        firstMessage: greeting,
        firstMessageMode: 'assistant-speaks-first',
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
              content: `${cfg.systemPrompt || `You are the outbound follow-up agent for ${s.business_name || 'our business'}. Confirm who you are speaking with, state the reason for the call, and keep it short.`}\nBusiness name: ${s.business_name || ''}`,
            },
          ],
        },
        ...(cfg.voicemail_detection
          ? {
              voicemailDetectionEnabled: true,
              ...(cfg.voicemail_action === 'leave_message' && cfg.voicemail_message
                ? { voicemailMessage: cfg.voicemail_message }
                : {}),
            }
          : {}),
      };
    }

    if (Object.keys(dynamicVariables).length > 0) {
      payload.assistantOverrides = {
        variableValues: dynamicVariables,
        ...(payload.assistant ? { assistant: payload.assistant } : {}),
      };
      if (payload.assistantOverrides.assistant) {
        payload.assistant = undefined;
      }
    }

    const vapiRes = await fetch('https://api.vapi.ai/call', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${vapiApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });
    const vapiData = await vapiRes.json().catch(() => null);
    if (!vapiRes.ok) {
      return json(
        { ok: false, error: vapiData?.message ?? vapiData?.error ?? 'Vapi call failed' },
        502,
      );
    }

    // Seed the calls row so the Live Call tab rings and streams the transcript
    const { error: insertErr } = await supabase.from('calls').insert({
      call_id: vapiData.id,
      caller_name: body?.customer_name ?? 'Outbound Call',
      caller_number: phoneNumber,
      direction: 'outbound',
      status: 'in_progress',
      started_at: new Date().toISOString(),
    });
    if (insertErr) {
      return json({
        ok: true,
        call_id: vapiData.id,
        warning: `Call started but Live Call tracking failed: ${insertErr.message}`,
      });
    }

    return json({ ok: true, call_id: vapiData.id });
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
