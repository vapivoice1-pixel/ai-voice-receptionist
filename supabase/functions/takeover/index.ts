// Break-In / Take-Over: bridges the live AI call to the owner's phone.
// Reads the call's controlUrl from the calls table (or accepts control_url in
// the request body) and tells Vapi to transfer the caller over Telnyx.
import { createClient } from 'npm:@supabase/supabase-js@2.58.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    const { call_id, control_url, owner_phone, from_number } = (await req.json()) as {
      call_id?: string;
      control_url?: string | null;
      owner_phone?: string;
      from_number?: string | null;
    };

    if (!call_id) return json({ error: 'call_id is required' }, 400);
    if (!owner_phone) return json({ error: 'owner_phone is required' }, 400);

    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    );

    // Resolve controlUrl: body override > calls table
    let controlUrl = control_url ?? null;
    if (!controlUrl) {
      const { data: callRow, error: callError } = await supabase
        .from('calls')
        .select('control_url')
        .eq('call_id', call_id)
        .maybeSingle();
      if (callError) throw callError;
      controlUrl = callRow?.control_url ?? null;
    }

    if (controlUrl) {
      // Real Vapi flow: POST to the call's control URL asking for a transfer
      // (forwardCall) to the owner's phone, bridged over Telnyx.
      const res = await fetch(controlUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'forwardCall',
          destination: { type: 'number', numberE164CheckEnabled: true, number: owner_phone },
          from: from_number ?? undefined,
        }),
      });
      if (!res.ok) {
        const detail = await res.text();
        console.error('Vapi controlUrl forward failed:', res.status, detail);
        return json(
          { error: `Vapi transfer failed (${res.status})`, detail: detail.slice(0, 300) },
          502
        );
      }
    } else {
      // Simulated / no control URL yet: log the takeover so the flow is testable
      console.log(
        `Takeover requested for call ${call_id}: would forward to ${owner_phone}${
          from_number ? ` via ${from_number}` : ''
        }`
      );
    }

    // Record the break-in moment in the transcript
    await supabase
      .from('call_transcripts')
      .insert({ call_id, speaker: 'Owner', text: 'Owner broke in — call transferred to you.' });

    await supabase.from('calls').update({ control_url: controlUrl }).eq('call_id', call_id);

    return json({
      ok: true,
      message: 'Caller is being bridged to your phone now.',
      call_id,
      transferred_to: owner_phone,
      via_control_url: !!controlUrl,
    });
  } catch (err) {
    console.error('takeover error:', err);
    return json({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
  }
});
