// deno-lint-ignore-file no-explicit-any
// Vapi webhook: enforces call routing, streams live transcripts, finalizes calls,
// saves summaries and appointments, and triggers Telnyx SMS alerts for
// missed/urgent/bypassed calls.
//
// Routing enforcement (see the routing block below for the exact semantics):
//   1. `assistant-request`  Vapi asks which assistant should take an inbound call.
//      We return the synced assistant when routing allows it, otherwise a spoken
//      message that ends the call (logged as a bypassed call). This only fires when
//      the Vapi phone number has NO assistant attached and its server URL points
//      at this function.
//   2. `status-update` in-progress  Safety net for numbers that are attached to the
//      assistant directly: if routing says "bypass", the live call is ended through
//      Vapi's call control URL.
//   3. `end-of-call-report`  Keeps logging and missed-call SMS active, including
//      for Missed / Overflow Only, without ever gating those calls.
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
const SETTINGS_ID = '00000000-0000-0000-0000-000000000001';

// Bypassed calls are stored as ended + missed rows (so they show up in the Inbox)
// whose summary starts with this marker.
const BYPASS_PREFIX = 'AI bypassed';

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

/** Runs slow side effects (SMS) without delaying Vapi's 7.5s assistant-request budget. */
function background(task: Promise<unknown>) {
  const safe = task.catch((err) => console.error('background task failed:', err));
  try {
    if (typeof EdgeRuntime !== 'undefined' && EdgeRuntime?.waitUntil) {
      EdgeRuntime.waitUntil(safe);
      return;
    }
  } catch {
    // fall through
  }
  void safe;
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

function extractControlUrl(message: Record<string, any>): string | null {
  return (message.call?.monitor?.controlUrl ??
    message.call?.artifact?.controlUrl ??
    message.artifact?.controlUrl ??
    message.controlUrl ??
    null) as string | null;
}

/**
 * The moment routing is judged: the call's own creation time, so the
 * assistant-request and the later in-progress update always agree, even for a
 * call that rings right at a window boundary. Falls back to "now".
 */
function callTime(message: Record<string, any>): Date {
  const now = new Date();
  const raw = message.call?.createdAt ?? message.call?.startedAt;
  if (typeof raw === 'string') {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime()) && Math.abs(now.getTime() - parsed.getTime()) < 10 * 60 * 1000) {
      return parsed;
    }
  }
  return now;
}

async function loadSettings(): Promise<Record<string, any> | null> {
  const { data, error } = await supabase
    .from('agent_settings')
    .select('business_name, business_hours, owner_phone, telnyx_number, missed_call_sms, inbound_config, expo_push_token')
    .eq('id', SETTINGS_ID)
    .maybeSingle();
  if (error) {
    console.error('Failed to load agent_settings:', error);
    return null;
  }
  return (data as Record<string, any> | null) ?? null;
}

/** The Agent Setup toggle lives in inbound_config; the legacy column is the fallback. */
function smsEnabled(settings: Record<string, any> | null): boolean {
  const fromConfig = settings?.inbound_config?.missed_call_sms;
  if (typeof fromConfig === 'boolean') return fromConfig;
  if (typeof settings?.missed_call_sms === 'boolean') return settings.missed_call_sms;
  return true;
}

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

function isExpoPushToken(t: unknown): t is string {
  return typeof t === 'string' && /^Expo(nent)?PushToken\[.+\]$/.test(t);
}

/**
 * Expo push notification to the owner's phone. Skips quietly when no token is
 * saved; never throws. A DeviceNotRegistered reply clears the stale token so the
 * app registers a fresh one on its next launch.
 */
async function sendPush(
  settings: Record<string, any> | null,
  notification: { title: string; body: string; data?: Record<string, unknown> }
) {
  const token = settings?.expo_push_token;
  if (!isExpoPushToken(token)) return;
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    const access = Deno.env.get('EXPO_ACCESS_TOKEN');
    if (access) headers.Authorization = `Bearer ${access}`;

    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        to: token,
        sound: 'default',
        priority: 'high',
        channelId: 'calls',
        ...notification,
      }),
    });
    if (!res.ok) {
      console.error('Expo push failed:', res.status, await res.text());
      return;
    }
    const body = (await res.json().catch(() => null)) as {
      data?: { status?: string; message?: string; details?: { error?: string } };
    } | null;
    if (body?.data?.status === 'error') {
      console.error('Expo push rejected:', body.data.message);
      if (body.data.details?.error === 'DeviceNotRegistered') {
        await supabase.from('agent_settings').update({ expo_push_token: null }).eq('id', SETTINGS_ID);
      }
    }
  } catch (err) {
    console.error('Expo push error:', err);
  }
}

async function alertOwner(settings: Record<string, any> | null, text: string) {
  if (!settings || !smsEnabled(settings) || !settings.owner_phone || !settings.telnyx_number) return;
  await sendTelnyxSms(settings.owner_phone, settings.telnyx_number, text);
}

function bypassMessage(settings: Record<string, any> | null, decision: RoutingDecision): string {
  const biz = settings?.business_name ? settings.business_name : 'our office';
  if (decision.code === 'business_hours') {
    return `Thanks for calling ${biz}. Our team is available right now, so please try your call again in a moment. Goodbye.`;
  }
  return `Thanks for calling ${biz}. We can't take your call right now. Please try again during business hours. Goodbye.`;
}

/** Writes the bypass to the calls table and tells the owner. Never throws. */
async function recordBypass(
  callId: string | undefined,
  callerNumber: string,
  decision: RoutingDecision,
  settings: Record<string, any> | null
) {
  if (callId) {
    const now = new Date().toISOString();
    const { error } = await supabase.from('calls').upsert(
      {
        call_id: callId,
        caller_number: callerNumber,
        started_at: now,
        ended_at: now,
        duration_seconds: 0,
        intent: 'New Lead',
        summary: `${BYPASS_PREFIX} — ${decision.reason}`,
        missed: true,
        direction: 'inbound',
        status: 'ended',
        control_url: null,
      },
      { onConflict: 'call_id' }
    );
    if (error) console.error('Failed to log bypassed call:', error);
  }
  background(
    alertOwner(
      settings,
      `Call from ${callerNumber} was not taken by the AI (${decision.short}). It's logged in your Inbox.`
    )
  );
  background(
    sendPush(settings, {
      title: 'Call not taken by the AI',
      body: `${callerNumber} called (${decision.short}). It's logged in your Inbox.`,
      data: { type: 'missed_call', callId: callId ?? null },
    })
  );
}

async function isBypassedCall(callId: string): Promise<boolean> {
  const { data, error } = await supabase
    .from('calls')
    .select('summary')
    .eq('call_id', callId)
    .maybeSingle();
  if (error) {
    console.error('Bypass lookup failed:', error);
    return false;
  }
  const summary = (data as { summary?: string | null } | null)?.summary;
  return typeof summary === 'string' && summary.startsWith(BYPASS_PREFIX);
}

async function postControl(controlUrl: string, body: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await fetch(controlUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) console.error('Vapi control command failed:', res.status, await res.text());
    return res.ok;
  } catch (err) {
    console.error('Vapi control command error:', err);
    return false;
  }
}

/**
 * Safety net for numbers attached straight to the assistant (no assistant-request).
 * Returns true only when the live call was actually ended and logged as bypassed;
 * if the call cannot be ended we leave it alone rather than mislabel it.
 */
async function enforceRoutingOnLiveCall(callId: string, message: Record<string, any>): Promise<boolean> {
  const settings = await loadSettings();
  if (!settings) return false; // fail open
  const decision = evaluateRouting(resolveRouting(settings.inbound_config ?? {}), callTime(message));
  if (decision.engage) return false;

  const controlUrl = extractControlUrl(message);
  if (!controlUrl) {
    console.error(
      `Routing says bypass for call ${callId} (${decision.short}) but no controlUrl was provided; the AI stays on this call.`
    );
    return false;
  }

  const spoken = await postControl(controlUrl, {
    type: 'say',
    content: bypassMessage(settings, decision),
    endCallAfterSpoken: true,
  });
  const ended = spoken || (await postControl(controlUrl, { type: 'end-call' }));
  if (!ended) return false;

  await recordBypass(callId, extractCallerNumber(message), decision, settings);
  return true;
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

    // --- assistant-request: decide whether the AI takes this inbound call ----
    if (type === 'assistant-request') {
      const settings = await loadSettings();
      if (!settings) {
        return json({ error: "Sorry, we can't take your call right now. Please try again shortly." });
      }
      const cfg = settings.inbound_config ?? {};
      const decision = evaluateRouting(resolveRouting(cfg), callTime(message));

      if (decision.engage) {
        if (cfg.assistant_id) {
          return json({ assistantId: cfg.assistant_id });
        }
        console.error('assistant-request: no inbound assistant_id synced yet; run sync-vapi-assistant.');
        await recordBypass(callId, extractCallerNumber(message), {
          ...decision,
          engage: false,
          reason: 'No inbound assistant has been synced to Vapi yet.',
          short: 'no assistant configured',
        }, settings);
        return json({ error: "Sorry, we can't take your call right now. Please try again shortly." });
      }

      await recordBypass(callId, extractCallerNumber(message), decision, settings);
      return json({ error: bypassMessage(settings, decision) });
    }

    if (!callId) {
      return json({ error: 'Missing call id' }, 400);
    }

    // --- status-update: call started / in progress -------------------------
    if (type === 'status-update') {
      const status = (message.status ?? '') as string;
      if (status === 'in-progress') {
        // Safety net for inbound calls that skipped assistant-request.
        if (message.call?.type === 'inboundPhoneCall') {
          const bypassed = await enforceRoutingOnLiveCall(callId, message);
          if (bypassed) {
            return json({ ok: true, handled: 'status-update', routing: 'bypassed' });
          }
        }
        const { error } = await supabase.from('calls').upsert(
          {
            call_id: callId,
            caller_number: extractCallerNumber(message),
            started_at: new Date().toISOString(),
            status: 'in_progress',
            control_url: extractControlUrl(message),
          },
          { onConflict: 'call_id' }
        );
        if (error) throw error;

        if (message.call?.type === 'inboundPhoneCall') {
          const callerNumber = extractCallerNumber(message);
          background(
            loadSettings().then((s) =>
              sendPush(s, {
                title: 'Incoming call',
                body: `${callerNumber} is calling. Your AI receptionist picked up.`,
                data: { type: 'incoming_call', callId },
              })
            )
          );
        }
      } else if (status === 'ended' || status === 'completed') {
        // Don't overwrite the record of a call routing already turned away.
        if (await isBypassedCall(callId)) {
          return json({ ok: true, handled: 'status-update', routing: 'bypassed' });
        }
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
      // A call routing turned away already has its final record (and its alert).
      if (await isBypassedCall(callId)) {
        return json({ ok: true, handled: 'end-of-call-report', routing: 'bypassed' });
      }
      const endedReason = (message.endedReason ?? '') as string;
      if (endedReason.startsWith('assistant-request-returned')) {
        return json({ ok: true, handled: 'end-of-call-report', skipped: endedReason });
      }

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

      const isInbound = call.type !== 'outboundPhoneCall';
      const settings = await loadSettings();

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
          if (apptError) {
            console.error('Appointment insert failed:', apptError);
          } else {
            const who =
              structured.customer_name ?? structured.customerName ?? callRow.caller_name ?? callRow.caller_number;
            const when = startsAt.toLocaleString('en-US', {
              timeZone: resolveRouting(settings?.inbound_config ?? {}).timezone,
              weekday: 'short',
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            });
            background(
              sendPush(settings, {
                title: 'Appointment booked',
                body: `${who} · ${structured.service ?? structured.reason ?? 'Appointment'} · ${when}`,
                data: { type: 'appointment_booked', callId },
              })
            );
          }
        }
      }

      // Telnyx SMS alert to the owner. Missed and urgent calls always qualify; in
      // Missed / Overflow Only every AI-handled inbound call is, by definition, a
      // call the owner didn't answer, so each one gets the missed-call text too.
      const overflowCall =
        isInbound && resolveRouting(settings?.inbound_config ?? {}).mode === 'missed_overflow';

      if (missed || intent === 'Urgent' || overflowCall) {
        const alertText =
          intent === 'Urgent'
            ? `URGENT call from ${callRow.caller_number}: ${summary || 'See app for details.'}`
            : `Missed call from ${callRow.caller_number}. ${summary || 'AI agent took a message.'}`;
        await alertOwner(settings, alertText);
      }

      // Push: urgent, missed, overflow and after-hours inbound calls.
      const afterHoursCall =
        isInbound && resolveRouting(settings?.inbound_config ?? {}).mode === 'after_hours';
      const urgentCall = intent === 'Urgent';
      if (missed || urgentCall || overflowCall || afterHoursCall) {
        const [title, kind] = urgentCall
          ? ['Urgent call', 'urgent_call']
          : missed
            ? ['Missed call', 'missed_call']
            : afterHoursCall
              ? ['After-hours call', 'after_hours_call']
              : ['Overflow call', 'overflow_call'];
        background(
          sendPush(settings, {
            title,
            body: `${callRow.caller_number}: ${summary || 'The AI took a message. See your Inbox.'}`,
            data: { type: kind, callId },
          })
        );
      }

      return json({ ok: true, handled: 'end-of-call-report', intent, missed, overflow: overflowCall });
    }

    return json({ ok: true, ignored: type || 'unknown type' });
  } catch (err) {
    console.error('vapi-webhook error:', err);
    return json({ error: err instanceof Error ? err.message : 'Internal error' }, 500);
  }
});
