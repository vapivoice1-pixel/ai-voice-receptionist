# Project memory

## Product intent & audience

- iOS/Android native-only mobile app (Expo + Expo Router + TypeScript) for a solo business owner to monitor and control an AI phone agent that answers calls on their behalf.
- Core flows: watch live call transcripts in real time, break into/take over an active call, review completed calls with AI summaries, manage AI-booked appointments, and configure the AI agent's behavior.
- Target device for testing: iPhone 11 via Expo Go; mobile-only, no web routes or react-native-web views.
- Audience is a single owner/operator, not multi-tenant end users.

## Brand personality & voice

- Professional, calm, "control room" feel — the owner is in command of their AI receptionist.
- Copy should be terse and action-oriented (e.g., "Break In / Take Over Call", status badges like `Live Call Active`).

## Visual design & UX direction

- High-contrast dark-mode native UI, clean and minimal, optimized for iPhone 11 screen size.
- 4 bottom tabs: Live Call (`app/(tabs)/index.tsx`), Inbox, Calendar, Agent Setup (`app/(tabs)/settings.tsx`).
- Live Call tab: status badge, caller number, duration timer, animated native audio pulse indicator, auto-scrolling `FlatList` transcript with distinct Caller vs AI Agent bubbles, prominent red Break In button fixed at bottom, plus a "Simulate Live Call" button at top for testing without a real call.
- Inbox: call list cards with caller, datetime, duration, intent badge (`Booked`, `New Lead`, `Urgent`, `Spam`), 3-bullet AI summary; tap opens native bottom-sheet/modal with full transcript, `expo-av` audio player, and Call Back (`tel:`) / Text Back (`sms:`) quick actions.
- Calendar: appointment list (client, phone, service, datetime, status) with Google Calendar sync toggle and business hours picker.
- Agent Setup: structured as "wrappers" (e.g., Inbound Receptionist wrapper), with an onboarding wizard, dual wrappers, presets, and a dialer flow; form bound to `agent_settings` — business name, Telnyx number, owner break-in phone, AI greeting, hours, knowledge/FAQs, VIP bypass numbers, missed-call auto-SMS toggle.
- Agent Setup call routing: four-mode selector ("24/7", "Scheduled Hours Only", "After Hours Only", "Missed / Overflow Only") synced with the existing "Answer Calls 24/7" toggle; Scheduled/After Hours modes show day-of-week toggles (Mon–Sun), start/end time pickers, and a Time Zone selector (default `America/Los_Angeles`). Saves must give explicit status/error feedback — no silent failures.

## Decisions, constraints & rationale

- Supabase project in use: `https://mwirzvkhqyjzamvnqxah.supabase.co` with anon key stored in the client config (keys provided by user).
- Tables: `agent_settings`, `calls`, `call_transcripts`, `appointments`; Realtime enabled on `call_transcripts` (filtered by active `call_id`).
- `agent_settings` call routing fields: `routing_mode`, `schedule_days`, `schedule_start`, `schedule_end`, `schedule_timezone` (added to data layer; UI pending).
- Edge Functions (Deno, in `supabase/functions/`): `vapi-webhook` (handles `status-update`, `transcript`, `end-of-call-report`; streams transcripts, saves summaries/appointments, sends Telnyx SMS for missed/urgent) and `takeover` (bridges caller to owner's iPhone via Vapi `controlUrl` + Telnyx). Also a `sync-vapi-assistant` function that pushes agent config to Vapi.
- Enforcement plan: `sync-vapi-assistant` and `vapi-webhook` must respect routing mode/timezone — Scheduled Hours Only = AI answers only within window; After Hours Only = AI answers only outside business hours; Missed/Overflow Only = keep missed-call SMS/logging and pair with conditional carrier forwarding, no unconditional pickup.
- `supabase/schema.sql` snapshot exists; database schema survived a project reset — no migration needed on rebuild.
- Edge functions are deployed and in sync with local code; Deno functions excluded from app typecheck.
- Data layer is shared (`lib/` files) across tabs; simulate-call flow drives the same transcript/takeover path as real calls so Expo Go testing is end-to-end.
- To go live: point the Vapi phone number webhook at the deployed `vapi-webhook` URL and set `TELNYX_API_KEY` secret on the Supabase project (not yet confirmed done by user).

## Open questions & assumptions

- Assume single active call at a time (active `call_id` drives the realtime filter); multi-concurrent-call handling unaddressed.
- Assume Vapi is the voice AI provider and Telnyx the telephony/SMS provider; `TELNYX_API_KEY` secret not yet confirmed configured.
- **Routing feature partially done**: data-layer routing fields exist and typecheck passes, but the visible mode selector/pickers UI in Agent Setup, the 24/7-toggle sync, and schedule enforcement in `sync-vapi-assistant`/`vapi-webhook` are NOT yet built.
- Missed/Overflow mode assumes conditional carrier/line forwarding is configured outside the app; unclear how the app verifies forwarding setup.
- Google Calendar sync toggle and business hours picker UI exist; actual Google Calendar API integration not confirmed as implemented.
- Auth: app uses the anon key without a confirmed user auth layer — RLS/security model for the owner's device unverified.
- Recording playback depends on `recording_url` from Vapi's end-of-call report; behavior when missing not specified.