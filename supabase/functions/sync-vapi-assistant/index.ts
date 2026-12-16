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

// ---------------------------------------------------------------------------
// Call routing. This block is intentionally identical in sync-vapi-assistant and
// vapi-webhook (each function deploys as a single self-contained file).
//
// Semantics
//   24_7             AI answers every call.
//   scheduled        AI answers only inside the window (schedule_days x start-end).
//   after_hours      AI answers only OUTSIDE the window (the window = business hours).
//   missed_overflow  AI answers calls that reach the Vapi number after the owner's
//                    phone went unanswered (conditional carrier forwarding); the
//                    server never gates these by time.
// A window is [start, end) in schedule_timezone. If end <= start it runs overnight
// and belongs to the day it STARTS on (Fri 22:00-06:00 covers Sat 00:00-06:00).
// A malformed schedule never drops calls: scheduled / after_hours fail open.
// ---------------------------------------------------------------------------
type RoutingMode = '24_7' | 'scheduled' | 'after_hours' | 'missed_overflow';

const ROUTING_MODES: RoutingMode[] = ['24_7', 'scheduled', 'after_hours', 'missed_overflow'];
const DAY_KEYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DEFAULT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const DEFAULT_START = '09:00';
const DEFAULT_END = '17:00';
const DEFAULT_TIMEZONE = 'America/Los_Angeles';

interface ResolvedRouting {
  mode: RoutingMode;
  days: string[];
  start: string;
  end: string;
  startMin: number;
  endMin: number;
  timezone: string;
  problems: string[];
}

interface RoutingDecision {
  engage: boolean;
  code:
    | 'always_on'
    | 'inside_window'
    | 'outside_window'
    | 'after_hours'
    | 'business_hours'
    | 'overflow'
    | 'invalid_schedule';
  reason: string;
  short: string;
  localTime: string;
}

function needsSchedule(mode: RoutingMode): boolean {
  return mode === 'scheduled' || mode === 'after_hours';
}

function normalizeDay(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const key = v.trim().slice(0, 3).toLowerCase();
  return DAY_KEYS.find((d) => d.toLowerCase() === key) ?? null;
}

function parseHHMM(v: unknown): number | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function fmt12(hhmm: string): string {
  const mins = parseHHMM(hhmm);
  if (mins === null) return hhmm;
  const h24 = Math.floor(mins / 60);
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad2(mins % 60)} ${h24 >= 12 ? 'PM' : 'AM'}`;
}

function describeDays(days: string[]): string {
  const picked = DAY_KEYS.filter((d) => days.includes(d));
  if (picked.length === 0) return 'no days';
  if (picked.length === 7) return 'every day';
  const runs: string[] = [];
  let i = 0;
  while (i < picked.length) {
    let j = i;
    while (j + 1 < picked.length && DAY_KEYS.indexOf(picked[j + 1]) === DAY_KEYS.indexOf(picked[j]) + 1) j += 1;
    runs.push(j - i >= 2 ? `${picked[i]}-${picked[j]}` : picked.slice(i, j + 1).join(', '));
    i = j + 1;
  }
  return runs.join(', ');
}

function describeSchedule(r: ResolvedRouting): string {
  return `${describeDays(r.days)} ${fmt12(r.start)}-${fmt12(r.end)} ${r.timezone}`;
}

// deno-lint-ignore no-explicit-any
function resolveRouting(cfg: any): ResolvedRouting {
  const rawMode = cfg?.routing_mode;
  const mode: RoutingMode = ROUTING_MODES.includes(rawMode)
    ? rawMode
    : cfg?.answer_247 === false
      ? 'scheduled'
      : '24_7';
  const problems: string[] = [];

  let days = DEFAULT_DAYS;
  if (Array.isArray(cfg?.schedule_days)) {
    const normalized = cfg.schedule_days.map(normalizeDay);
    if (normalized.some((d: string | null) => d === null)) problems.push('unrecognized day name');
    days = DAY_KEYS.filter((d) => normalized.includes(d));
    if (days.length === 0) problems.push('no days selected');
  }

  const start = cfg?.schedule_start ? String(cfg.schedule_start) : DEFAULT_START;
  const end = cfg?.schedule_end ? String(cfg.schedule_end) : DEFAULT_END;
  let startMin = parseHHMM(start);
  let endMin = parseHHMM(end);
  if (startMin === null) {
    problems.push(`invalid start time "${start}"`);
    startMin = parseHHMM(DEFAULT_START)!;
  }
  if (endMin === null) {
    problems.push(`invalid end time "${end}"`);
    endMin = parseHHMM(DEFAULT_END)!;
  }
  if (startMin === endMin) problems.push('start and end time are the same');

  let timezone = cfg?.schedule_timezone ? String(cfg.schedule_timezone) : DEFAULT_TIMEZONE;
  if (!isValidTimeZone(timezone)) {
    problems.push(`unknown time zone "${timezone}"`);
    timezone = DEFAULT_TIMEZONE;
  }

  return { mode, days, start, end, startMin, endMin, timezone, problems };
}

function localParts(at: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const weekday = get('weekday');
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  return { weekday, minutes: hour * 60 + minute, label: `${weekday} ${pad2(hour)}:${pad2(minute)}` };
}

function insideWindow(r: ResolvedRouting, weekday: string, minutes: number): boolean {
  const today = r.days.includes(weekday);
  if (r.startMin < r.endMin) {
    return today && minutes >= r.startMin && minutes < r.endMin;
  }
  const prev = DAY_KEYS[(DAY_KEYS.indexOf(weekday) + 6) % 7];
  return (today && minutes >= r.startMin) || (r.days.includes(prev) && minutes < r.endMin);
}

function evaluateRouting(r: ResolvedRouting, at: Date = new Date()): RoutingDecision {
  const { weekday, minutes, label } = localParts(at, r.timezone);
  const localTime = `${label} ${r.timezone}`;

  if (r.mode === '24_7') {
    return { engage: true, code: 'always_on', reason: 'Routing is 24/7.', short: '24/7', localTime };
  }
  if (r.mode === 'missed_overflow') {
    return {
      engage: true,
      code: 'overflow',
      reason: 'Missed / overflow call handed to the AI.',
      short: 'missed/overflow call',
      localTime,
    };
  }
  if (r.problems.length > 0) {
    return {
      engage: true,
      code: 'invalid_schedule',
      reason: `Routing schedule is invalid (${r.problems.join('; ')}); answering by default.`,
      short: 'invalid schedule, answered by default',
      localTime,
    };
  }

  const inside = insideWindow(r, weekday, minutes);
  const win = describeSchedule(r);
  if (r.mode === 'scheduled') {
    return inside
      ? {
          engage: true,
          code: 'inside_window',
          reason: `Inside scheduled hours (${win}); local time ${localTime}.`,
          short: 'inside scheduled hours',
          localTime,
        }
      : {
          engage: false,
          code: 'outside_window',
          reason: `Outside scheduled hours (${win}); local time ${localTime}.`,
          short: 'outside scheduled hours',
          localTime,
        };
  }
  return inside
    ? {
        engage: false,
        code: 'business_hours',
        reason: `During business hours (${win}) and routing is After Hours Only; local time ${localTime}.`,
        short: 'during business hours (After Hours Only)',
        localTime,
      }
    : {
        engage: true,
        code: 'after_hours',
        reason: `After hours (business hours ${win}); local time ${localTime}.`,
        short: 'after hours',
        localTime,
      };
}

/** One prompt line so the assistant knows why it is picking up this call. */
function routingPromptLine(r: ResolvedRouting): string {
  switch (r.mode) {
    case 'scheduled':
      return `Call routing: you only answer during the owner's scheduled hours (${describeSchedule(r)}). Behave as the business's live receptionist.`;
    case 'after_hours':
      return `Call routing: you cover calls outside business hours (business hours are ${describeSchedule(r)}). The team is currently unavailable: help with what you can, take a detailed message, and offer the next available appointment.`;
    case 'missed_overflow':
      return 'Call routing: you only receive calls the team could not answer. Briefly apologize that nobody was available, then help or take a detailed message.';
    default:
      return 'Call routing: you answer every call, 24/7.';
  }
}

// ---------------------------------------------------------------------------
// Voice settings (Voice Picker): provider, voiceId, speed, language, background.
// ---------------------------------------------------------------------------
type VoiceLanguage = 'en' | 'es' | 'multi';

const DEFAULT_VOICE_PROVIDER = 'vapi';
const DEFAULT_VOICE_ID = 'Clara';
const LEGACY_VOICE_PROVIDER = '11labs';
const MIN_SPEED = 0.8;
const MAX_SPEED = 1.2;

const TRANSCRIBER_LANGUAGE: Record<VoiceLanguage, string> = {
  en: 'en-US',
  es: 'es',
  multi: 'multi',
};

function normalizeVoiceProvider(raw: unknown): string {
  const p = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!p) return LEGACY_VOICE_PROVIDER;
  if (p === 'elevenlabs' || p === 'eleven_labs' || p === 'eleven-labs' || p === 'eleven labs') return '11labs';
  return p;
}

function resolveLanguage(raw: unknown): VoiceLanguage {
  return raw === 'es' || raw === 'multi' ? raw : 'en';
}

function resolveSpeed(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.round(Math.min(MAX_SPEED, Math.max(MIN_SPEED, n)) * 100) / 100;
}

// Vapi voices that support Vapi Voices V2 (docs.vapi.ai/providers/voice/vapi-voices).
// V2 is opt-in per assistant via `version: 2`; without it these voices run the old model.
const VAPI_V2_VOICES = [
  'Clara',
  'Elliot',
  'Emma',
  'Godfrey',
  'Kai',
  'Layla',
  'Naina',
  'Neil',
  'Nico',
  'Sagar',
  'Savannah',
  'Sid',
];
// Retired by Vapi on 2026-03-01. A saved config that still names one is moved to Clara.
const VAPI_RETIRED_VOICES = ['spencer', 'neha', 'harry', 'cole', 'paige', 'hana', 'lily', 'kylie'];

/**
 * Vapi voice object.
 *  - Unset voice -> Vapi "Clara" (the app default). A bare voice_id with no provider is a
 *    legacy config and stays on ElevenLabs.
 *  - vapi: V2 voices get `version: 2` and a `language` (en / es / auto for bilingual).
 *    Older voices get a v1 locale code, or none for bilingual (v1 cannot auto-detect).
 *  - 11labs: when the owner picked a language, use Flash v2.5 (the only model that enforces
 *    one) and pin en / es; bilingual leaves the language to the model. Untouched legacy
 *    configs keep the provider default model and no language.
 *  - speed is sent only for providers where it is a 0.8-1.2 multiplier (vapi, 11labs).
 */
function buildVoice(cfg: any, language: VoiceLanguage): { voice: Record<string, unknown>; warnings: string[] } {
  const warnings: string[] = [];
  const rawId = typeof cfg?.voice_id === 'string' ? cfg.voice_id.trim() : '';
  const provider = rawId ? normalizeVoiceProvider(cfg?.voice_provider) : DEFAULT_VOICE_PROVIDER;
  let voiceId = rawId || DEFAULT_VOICE_ID;

  if (provider === 'vapi' && VAPI_RETIRED_VOICES.includes(voiceId.toLowerCase())) {
    warnings.push(`Vapi retired the voice "${voiceId}"; using Clara instead.`);
    voiceId = DEFAULT_VOICE_ID;
  }

  const voice: Record<string, unknown> = { provider, voiceId };

  if (provider === 'vapi') {
    const v2 = VAPI_V2_VOICES.find((n) => n.toLowerCase() === voiceId.toLowerCase());
    if (v2) {
      voice.voiceId = v2;
      voice.version = 2;
      voice.language = language === 'multi' ? 'auto' : language;
    } else if (language === 'en') {
      voice.language = 'en-US';
    } else if (language === 'es') {
      voice.language = 'es-ES';
    }
  }

  if (provider === 'vapi' || provider === '11labs') {
    voice.speed = resolveSpeed(cfg?.voice_speed);
  }

  if (provider === '11labs' && (cfg?.voice_language === 'en' || cfg?.voice_language === 'es' || cfg?.voice_language === 'multi')) {
    voice.model = 'eleven_flash_v2_5';
    if (language !== 'multi') voice.language = language;
  }

  return { voice, warnings };
}

/**
 * Vapi's backgroundSound accepts "off", "office", or a URL to an audio file.
 *   off / office  -> sent as is
 *   default       -> "office", which is Vapi's own default for phone calls. It is
 *                    sent explicitly because PATCH leaves an omitted field alone,
 *                    so omitting it could not undo an earlier Off or Custom.
 *   custom        -> the https URL from background_sound_url; if it is missing or
 *                    not https we fall back to the default and warn instead of
 *                    sending a value Vapi would reject
 */
function buildBackgroundSound(raw: unknown, url: unknown): { value: string; label: string; warning?: string } {
  if (raw === 'off') return { value: 'off', label: 'off' };
  if (raw === 'office') return { value: 'office', label: 'office' };
  if (raw === 'custom') {
    const u = typeof url === 'string' ? url.trim() : '';
    if (/^https:\/\/\S+$/i.test(u)) return { value: u, label: 'custom' };
    return {
      value: 'office',
      label: 'default',
      warning: 'Custom background sound needs an https:// audio URL; using the Vapi default instead.',
    };
  }
  return { value: 'office', label: 'default' };
}

function languagePromptLine(language: VoiceLanguage): string {
  if (language === 'es') {
    return 'Language: speak Spanish with every caller, using natural, polite phrasing.';
  }
  if (language === 'multi') {
    return 'Language: callers may speak English or Spanish. Reply in the language the caller uses and switch if they switch.';
  }
  return '';
}


// ---------------------------------------------------------------------------
// Telnyx number -> Vapi (import + routing), so no manual dashboard steps.
//
// Uses the Telnyx v2 key already stored as the TELNYX_API_KEY secret:
//   1. find (or create) a Telnyx credential in Vapi,
//   2. import the owner's Telnyx number into Vapi (or update it if already there),
//   3. point it at the inbound assistant, or, for Scheduled / After Hours routing, leave the
//      assistant empty so Vapi asks our webhook (assistant-request) on every call,
//   4. set the number's Server URL to the vapi-webhook function,
//   5. save Vapi's phone number id in agent_settings.telnyx_phone_number_id (used for outbound calls).
// ---------------------------------------------------------------------------
interface PhoneResult {
  ok: boolean;
  skipped?: boolean;
  action?: 'imported' | 'updated';
  phone_number_id?: string;
  number?: string;
  routes_to?: 'assistant' | 'webhook';
  error?: string;
}

function toE164(raw: unknown): string | null {
  const text = String(raw ?? '').trim();
  const digits = text.replace(/\D/g, '');
  if (!digits) return null;
  if (text.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

async function vapiCall(vapiKey: string, path: string, method: string, body?: unknown) {
  const res = await fetch(`https://api.vapi.ai${path}`, {
    method,
    headers: { Authorization: `Bearer ${vapiKey}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { ok: res.ok, status: res.status, data };
}

function vapiErrorText(data: any, fallback: string): string {
  const m = data?.message;
  const text = Array.isArray(m) ? m.join('; ') : typeof m === 'string' ? m : data?.error;
  return typeof text === 'string' && text ? text : fallback;
}

async function reconcilePhoneNumber(args: {
  vapiKey: string;
  telnyxKey: string | undefined;
  rawNumber: unknown;
  businessName: string;
  assistantId: string | undefined;
  mode: RoutingMode;
  webhookUrl: string;
}): Promise<PhoneResult> {
  const { vapiKey, telnyxKey, rawNumber, businessName, assistantId, mode, webhookUrl } = args;
  if (!String(rawNumber ?? '').trim()) return { ok: true, skipped: true };

  const number = toE164(rawNumber);
  if (!number) {
    return { ok: false, error: `"${String(rawNumber).trim()}" is not a valid phone number. Use a format like +12135550123.` };
  }
  if (!assistantId) {
    return { ok: false, number, error: 'The inbound assistant was not created, so the number cannot be connected yet.' };
  }

  // Scheduled / After Hours: no assistant on the number, so every call is decided by the webhook.
  const routesTo: 'assistant' | 'webhook' = mode === 'scheduled' || mode === 'after_hours' ? 'webhook' : 'assistant';
  const routing = { assistantId: routesTo === 'assistant' ? assistantId : null, server: { url: webhookUrl } };

  const list = await vapiCall(vapiKey, '/phone-number', 'GET');
  if (!list.ok) return { ok: false, number, error: `Could not read your Vapi numbers: ${vapiErrorText(list.data, `HTTP ${list.status}`)}` };
  const numbers: any[] = Array.isArray(list.data) ? list.data : Array.isArray(list.data?.results) ? list.data.results : [];
  const existing = numbers.find((n) => toE164(n?.number) === number);

  if (existing?.id) {
    const upd = await vapiCall(vapiKey, `/phone-number/${existing.id}`, 'PATCH', routing);
    if (!upd.ok) return { ok: false, number, error: `Could not update the number in Vapi: ${vapiErrorText(upd.data, `HTTP ${upd.status}`)}` };
    return { ok: true, action: 'updated', phone_number_id: existing.id, number, routes_to: routesTo };
  }

  if (!telnyxKey) {
    return { ok: false, number, error: 'TELNYX_API_KEY is not set in Supabase secrets, so the number cannot be imported into Vapi.' };
  }

  const creds = await vapiCall(vapiKey, '/credential', 'GET');
  const credList: any[] = Array.isArray(creds.data) ? creds.data : Array.isArray(creds.data?.results) ? creds.data.results : [];
  let credentialId: string | undefined = credList.find((c) => c?.provider === 'telnyx')?.id;
  if (!credentialId) {
    const made = await vapiCall(vapiKey, '/credential', 'POST', { provider: 'telnyx', apiKey: telnyxKey, name: 'Telnyx' });
    if (!made.ok || !made.data?.id) {
      return { ok: false, number, error: `Could not save your Telnyx key in Vapi: ${vapiErrorText(made.data, `HTTP ${made.status}`)}` };
    }
    credentialId = made.data.id as string;
  }

  const created = await vapiCall(vapiKey, '/phone-number', 'POST', {
    provider: 'telnyx',
    number,
    credentialId,
    name: `${businessName} line`,
    ...(routesTo === 'assistant' ? { assistantId } : {}),
    server: routing.server,
  });
  if (!created.ok || !created.data?.id) {
    return { ok: false, number, error: `Vapi could not import the number: ${vapiErrorText(created.data, `HTTP ${created.status}`)}` };
  }
  return { ok: true, action: 'imported', phone_number_id: created.data.id as string, number, routes_to: routesTo };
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
    let routingInvalid = false;
    let inboundMode: RoutingMode = '24_7';

    for (const wrapper of wrappers) {
      const cfg: any = { ...((wrapper === 'inbound' ? s.inbound_config : s.outbound_config) ?? {}) };
      if (!cfg.greeting && s.first_message) cfg.greeting = s.first_message;
      if (!cfg.greeting && s.greeting) cfg.greeting = s.greeting;

      // Call routing applies to the inbound receptionist only. A broken schedule is
      // rejected here instead of being pushed to Vapi, so it can never silently
      // turn into "AI never answers" or "AI always answers".
      let routing: ResolvedRouting | null = null;
      let routingDecision: RoutingDecision | null = null;
      if (wrapper === 'inbound') {
        routing = resolveRouting(cfg);
        if (needsSchedule(routing.mode) && routing.problems.length > 0) {
          routingInvalid = true;
          results[wrapper] = {
            ok: false,
            code: 'invalid_routing',
            error: `Invalid call routing schedule: ${routing.problems.join('; ')}. Fix it in Agent Setup and save again.`,
          };
          continue;
        }
        inboundMode = routing.mode;
        routingDecision = evaluateRouting(routing, new Date());
      }

      const businessName = s.business_name || 'the business';
      const greeting = cfg.greeting || 'Thanks for calling! How can I help you today?';
      const systemPrompt =
        cfg.systemPrompt ||
        `You are the friendly AI receptionist for ${businessName}. Answer questions, book appointments, and collect the caller's name, number, and reason. Be concise and confirm details back before finishing.`;

      const waitsForUser = s.speaks_first === false || s.speaks_first === 'assistant-waits-for-user';

      const variableNames: string[] = (cfg.variables ?? []).map((v: any) => v.key);
      const language = resolveLanguage(cfg.voice_language);
      const { voice, warnings: voiceWarnings } = buildVoice(cfg, language);
      const background = buildBackgroundSound(cfg.background_sound, cfg.background_sound_url);
      const warnings: string[] = [...voiceWarnings, ...(background.warning ? [background.warning] : [])];
      const assistant: Record<string, unknown> = {
        name: `${businessName} — ${wrapper === 'inbound' ? 'Inbound Receptionist' : 'Outbound Agent'}`,
        firstMessage: greeting,
        firstMessageMode: waitsForUser ? 'assistant-waits-for-user' : 'assistant-speaks-first',
        firstMessageInterruptionsEnabled: s.first_message_interruptions_enabled ?? true,
        voice,
        backgroundSound: background.value,
        transcriber: {
          provider: cfg.transcriber_provider || 'deepgram',
          model: cfg.transcriber_model || 'nova-2',
          language: TRANSCRIBER_LANGUAGE[language],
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
                routing ? routingPromptLine(routing) : '',
                languagePromptLine(language),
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

      const routingInfo =
        routing && routingDecision
          ? {
              mode: routing.mode,
              schedule_days: routing.days,
              schedule_start: routing.start,
              schedule_end: routing.end,
              schedule_timezone: routing.timezone,
              ai_engaged_now: routingDecision.engage,
              reason: routingDecision.reason,
            }
          : undefined;

      const voiceInfo = {
        provider: voice.provider,
        voiceId: voice.voiceId,
        speed: voice.speed ?? null,
        version: voice.version ?? null,
        voiceLanguage: voice.language ?? null,
        language,
        backgroundSound: background.label,
      };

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
        results[wrapper] = {
          ok: true,
          assistant_id: vapiData.id,
          routing: routingInfo,
          voice: voiceInfo,
          warnings,
          warning: updateErr.message,
        };
      } else {
        results[wrapper] = { ok: true, assistant_id: vapiData.id, routing: routingInfo, voice: voiceInfo, warnings };
      }
    }

    // Connect the Telnyx number to Vapi whenever the inbound assistant is synced.
    if (wrappers.includes('inbound')) {
      const inboundResult = results.inbound as { ok?: boolean; assistant_id?: string } | undefined;
      if (inboundResult?.ok) {
        try {
          const phone = await reconcilePhoneNumber({
            vapiKey: vapiApiKey,
            telnyxKey: Deno.env.get('TELNYX_API_KEY'),
            rawNumber: s.telnyx_number,
            businessName: s.business_name || 'Business',
            assistantId: inboundResult.assistant_id,
            mode: inboundMode,
            webhookUrl: `${Deno.env.get('SUPABASE_URL')}/functions/v1/vapi-webhook`,
          });
          results.phone = phone;
          if (phone.ok && phone.phone_number_id && phone.phone_number_id !== s.telnyx_phone_number_id) {
            const { error: idErr } = await supabase
              .from('agent_settings')
              .update({ telnyx_phone_number_id: phone.phone_number_id })
              .eq('id', SETTINGS_ID);
            if (idErr) console.error('Failed to save Vapi phone number id:', idErr.message);
          }
        } catch (err) {
          results.phone = { ok: false, error: err instanceof Error ? err.message : 'Could not reach Vapi' } satisfies PhoneResult;
        }
      }
    }

    return json({ ok: !routingInvalid, mode, results }, routingInvalid ? 422 : 200);
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : 'Unexpected error' }, 500);
  }
});
