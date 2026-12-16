# AI Voice Receptionist: handoff

Written 2026-12-14. Read this first, then `.bolt/memory.md` (older product notes; some lines are stale, see "Stale notes" below).

## 1. What this is

A mobile app (Expo / React Native, TypeScript, Expo Router) for a **single business owner** to run an AI phone receptionist.
Callers reach a Telnyx number, a Vapi voice assistant answers, and a Supabase backend stores calls, transcripts and appointments.
The app shows live calls (with a Break-In / take-over button), an Inbox of finished calls, a Calendar, and **Agent Setup** (the main settings screen).
There are no user accounts: one owner, one settings row, anon-key client by design.

## 2. Where everything lives

| Thing | Value |
|---|---|
| GitHub repo | `vapivoice1-pixel/ai-voice-receptionist`, branch `main` |
| Supabase project | `vapivoice_prod`, ref `mwirzvkhqyjzamvnqxah`, Free plan, us-west-1 (free projects pause after inactivity) |
| Expo / EAS | owner `vapi-voices-team`, slug `vapiai`, project id `9c430970-870e-426d-bb31-60176dca1c6d`, runtime `1.0.0`, update branch `preview` |
| Voice AI | Vapi (API key in Supabase secret `VAPI_API_KEY`) |
| Telephony + SMS | Telnyx (API key in Supabase secret `TELNYX_API_KEY`) |
| Test device | iPhone via **Expo Go** (open the latest update from the EAS "Update groups" page) |

Versions: Expo SDK 58, React Native 0.88, React 19.3, expo-router 58, supabase-js 2.58.

## 3. Architecture

```
Caller -> Telnyx number -> Vapi assistant (AI conversation)
                              |  server messages (assistant-request, status-update,
                              v   transcript, end-of-call-report)
                     Supabase edge function: vapi-webhook
                       -> writes calls / call_transcripts / appointments
                       -> sends owner SMS (Telnyx) and push (Expo)
Owner app <- Supabase (anon key; realtime on calls, call_transcripts, appointments)
Owner app -> edge functions: sync-vapi-assistant, start-outbound-call, takeover
```

### Edge functions (`supabase/functions/*/index.ts`, Deno, each deploys as ONE self-contained file)

| Function | Job | verify_jwt | Secrets it reads |
|---|---|---|---|
| `vapi-webhook` | Enforces call routing, streams transcripts, finalizes calls, saves appointments, SMS + push alerts | **false** (Vapi calls it) | `TELNYX_API_KEY`, `EXPO_ACCESS_TOKEN` (optional) |
| `sync-vapi-assistant` | Builds the Vapi assistant (prompt, voice, routing line, background sound) from `agent_settings` and creates/patches it; **also imports the Telnyx number into Vapi and points it at the agent / webhook** | true | `VAPI_API_KEY`, `TELNYX_API_KEY` |
| `start-outbound-call` | Places an outbound call through Vapi | true | `VAPI_API_KEY` |
| `takeover` | Bridges a live AI call to the owner's phone via Vapi `controlUrl` | true | none extra |

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically.
**The routing logic is deliberately copy-pasted into `sync-vapi-assistant` and `vapi-webhook`** (same block in both, marked by a banner comment) because each function ships as one file. Keep the two copies identical.

## 4. App map

- Tabs: `app/(tabs)/index.tsx` Live Call, `inbox.tsx`, `calendar.tsx`, `settings.tsx` (Agent Setup).
  `quick-dialer.tsx`, `template-library.tsx` and `variables-manager.tsx` also live in `app/(tabs)/` but are components imported by `settings.tsx` (not separate tabs). The onboarding wizard is `app/onboarding.tsx`.
- `lib/useAgentSettings.ts` is the shared data layer (load / save `agent_settings`, `saveWrapperConfig`, defaults). `lib/types.ts` has the types (`WrapperConfig` etc.).
- `components/VoicePickerModal.tsx`: voice catalog, search/filters, preview, tuning (language, speed, background sound).
- `lib/push.ts`: asks for notification permission after onboarding and saves `expo_push_token`.
- `lib/audio.ts`: lazy, crash-proof `expo-av` loader (see gotchas).
- `lib/presets.ts` preset packages (voice + transcriber + LLM bundles), `lib/industryTemplates.ts`, `lib/wizard.ts` onboarding data.
- `lib/supabase.ts` client (URL + public anon key, with fallbacks hard-coded).

## 5. Data model (Supabase Postgres)

Created by `supabase/setup.sql` (one paste, safe to re-run; it also lives in `schema.sql` + `migrations/`).
Tables: `agent_settings` (single row, fixed id `00000000-0000-0000-0000-000000000001`), `calls`, `call_transcripts`, `appointments`.

`agent_settings.inbound_config` and `outbound_config` are JSON "wrapper configs" (`WrapperConfig`). The per-agent settings live there:
- Routing: `routing_mode` (`24_7` | `scheduled` | `after_hours` | `missed_overflow`), `schedule_days` (`Mon`..`Sun`), `schedule_start`, `schedule_end` (`HH:MM` 24h), `schedule_timezone` (IANA, default `America/Los_Angeles`), plus legacy `answer_247`.
- Voice: `voice_provider` (`vapi` | `11labs`), `voice_id`, `voice_language` (`en` | `es` | `multi`), `voice_speed` (0.8 to 1.2), `background_sound` (`off` | `office` | `default` | `custom`) and `background_sound_url`. The Voice Card finds the display name by looking `voice_id` up in the catalog (no separate name is stored).
- Also: `assistant_id` (written by `sync-vapi-assistant`; not in the TS type), `greeting`, `systemPrompt`, `missed_call_sms`, `variables`, etc.

## 6. What has been built (all merged to `main`)

1. **Conditional call routing** (UI in Agent Setup + enforcement in `vapi-webhook` / `sync-vapi-assistant`).
   - Window is `[start, end)` in the schedule time zone; if end <= start it runs overnight and belongs to the day it **starts** on.
   - Scheduled = AI only inside the window; After Hours = AI only outside it; Missed/Overflow = AI never gated by time (assumes carrier forwards unanswered calls to the Vapi number) and every handled call gets the missed-call text.
   - Bad or invalid schedule **fails open** (AI answers). `sync-vapi-assistant` rejects an invalid schedule with HTTP 422.
   - A turned-away call is logged as an **ended + missed** row whose summary starts with `AI bypassed` (the Inbox only shows `status = 'ended'`), and the owner is alerted. Later Vapi events for that call do not overwrite it.
   - Enforcement points: `assistant-request` (returns the assistant id, or a spoken message that ends the call), plus an `in-progress` safety net that ends the live call through `controlUrl`.
2. **Voice picker** (Voice Card on Agent Setup, modal with 15 curated voices, Clara default).
   - Vapi voices are real v2 voices only; the sync sends `version: 2` and `language` (`en`/`es`/`auto`). Voices Vapi retired on 2026-03-01 (Spencer, Neha, Harry, Cole, Paige, Hana, Lily, Kylie) are mapped to Clara.
   - ElevenLabs voices use model `eleven_flash_v2_5` once a language is picked.
   - Latency tier and humanness ratings are **editorial rankings, not benchmarks**. No pricing text anywhere in the voice UI.
   - Background sound: Off / Office / Default (= Vapi's phone default `office`) / Custom URL (https only).
3. **Telnyx number -> Vapi, automatic** (`reconcilePhoneNumber` in `sync-vapi-assistant`; runs on every inbound sync, plus the "Connect number to Vapi" buttons in Agent Setup and on the last onboarding step).
   - Finds or creates a Telnyx credential in Vapi from the `TELNYX_API_KEY` secret, imports `agent_settings.telnyx_number` (normalized to E.164), or updates it if it already exists in Vapi.
   - 24/7 and Missed/Overflow: the inbound assistant is attached to the number. Scheduled / After Hours: the assistant is cleared (`assistantId: null`) so Vapi sends `assistant-request` to the webhook, which decides per call.
   - Always sets the number's Server URL to `<SUPABASE_URL>/functions/v1/vapi-webhook`.
   - Saves Vapi's phone number id into `agent_settings.telnyx_phone_number_id`, which `start-outbound-call` uses as Vapi's `phoneNumberId`. (This field used to hold a Telnyx id by mistake; the UI label now says "Vapi Phone Number ID".)
   - Result is returned as `results.phone` (`ok`, `action` imported/updated, `routes_to`, `error`); a failure never blocks the assistant sync. Written against Vapi's documented API and tested with a simulated Vapi only; **not yet confirmed against the real Vapi account.**
4. **Push notifications**: token saved to `agent_settings.expo_push_token`; `vapi-webhook` pushes for incoming, missed, urgent, overflow, after-hours, bypassed calls and booked appointments, and clears dead tokens.

## 7. Current state (what is verified and what is not)

Verified on 2026-12-14:
- `main` passes `npm ci`, `npm run typecheck` (`tsc`), and `deno check` on both main edge functions.
- `supabase/setup.sql` was run in the Supabase SQL editor: "Success. No rows returned". Tables now exist.
- Supabase function secrets `VAPI_API_KEY` and `TELNYX_API_KEY` are set. All four functions appear in the dashboard.
- The app loads in Expo Go on iPhone: onboarding, tabs, Agent Setup, voice picker all render. EAS Update publishes on every push to `main`.

**Not verified / needs checking:**
- The app has not been re-opened since the tables were created. Calendar and Agent Setup previously showed "Could not find the table 'public.agent_settings'"; confirm that is gone.
- The deployed edge function code may be **older than `main`**: the last auto-deploy (commit `891a02c`) failed in `supabase/setup-cli` with "rate limit exceeded" before deploying anything. Re-run it (see next steps).
- A real call has never been run end to end. Tap "Connect number to Vapi" in Agent Setup, check Vapi, Phone Numbers, then call the number. If the number does not receive calls after a successful connect, check the Telnyx side (number active and voice-enabled; for outbound, the Telnyx connection must be on the outbound voice profile) and Vapi Call Logs.
- Push on a real device; Inbox audio playback; voice sample clips (Vapi's published sample URLs, unverified, with an on-device fallback).

## 8. Next steps (priority order)

**P0**
1. **Onboarding sync call is missing auth headers.** `app/onboarding.tsx` (around line 284) POSTs to `/functions/v1/sync-vapi-assistant` with plain `fetch` and only `Content-Type`; the function has `verify_jwt = true`, so it returns 401 and the failure is only `console.warn`ed. Fix: use `supabase.functions.invoke('sync-vapi-assistant', { body })` or add `Authorization: Bearer ${SUPABASE_ANON_KEY}` and `apikey` headers. Also surface the failure to the user.
2. **Redeploy the edge functions**: GitHub, Actions, "Deploy Supabase Edge Functions", Re-run (or push any change under `supabase/functions/`). To stop the rate-limit failure, pin the CLI version in `.github/workflows/deploy-supabase-functions.yml` (`version:` to a fixed release) or pass `GITHUB_TOKEN`. Editing workflow files needs a token with the Workflows permission, or do it in the GitHub web UI.
3. **Delete the junk file** `.github/workflows/<hidden char>.github/workflows/1` (a rename accident with an invisible character in its name).
4. Open the app and confirm Calendar / Agent Setup / Inbox load without the missing-table error.

**P1**
5. Onboarding dumps the raw HTML of a Cloudflare error page into a red box. Detect HTML or long responses and show one short line ("Can't reach the server, try again").
6. `app.json` still has `"name": "bolt-expo-nativewind"` (shown in crash screens). Rename to match the slug `vapiai`.
7. Inbox recording playback uses `expo-av`, which **Expo Go for SDK 58 does not include**. It is loaded lazily and fails gracefully. Migrate Inbox and the voice picker preview to `expo-audio`.
8. `start-outbound-call` builds its own voice object when no assistant is synced; it ignores `version: 2`, language, speed and background sound. Reuse the sync logic.
9. Test push on a real build: remote push does not work in Expo Go on Android; use a development/preview build. `EXPO_ACCESS_TOKEN` is optional.
10. **Security**: row-level security allows `anon` full read/write on every table, and the anon key is embedded in the app (and the repo may be public). Fine for a single-owner prototype; add Supabase Auth and owner-only policies before real customer data is stored.
11. Tests: the routing, push, sync and setup-SQL checks used during development were throwaway harnesses (mock Supabase/Vapi/Expo/Telnyx plus a PGlite run of the SQL) and are **not in the repo**. Worth adding.
12. Routing enforcement needs the Vapi number to have **no assistant attached** and Server URL = `vapi-webhook` in Scheduled / After Hours modes; `sync-vapi-assistant` now does this automatically (see section 6, item 3).
13. `vapi-webhook` has no shared-secret check (anyone who knows the URL can POST to it). Add a Vapi server secret / `X-Vapi-Secret` verification.

## 9. Gotchas

- Expo Go SDK 58 lacks several native modules (`expo-av` confirmed). Any static import of a missing native module crashes the app on load.
- `supabase functions deploy` needs `--yes` in CI. Vapi `assistant-request` has a ~7.5 s response budget, so slow work (SMS, push) runs in the background via `EdgeRuntime.waitUntil`.
- Voice IDs: Vapi voices need `version: 2` to use v2; ElevenLabs ids are 20-character ids (older configs may hold short names like `sarah`, kept as aliases).
- Background sound `default` is stored as such and sent to Vapi as `office`.
- `.bolt/` is leftover from the Bolt builder where the app started; `supabase/functions-deploy-state.json` is Bolt's deploy record.

## 10. Stale notes in `.bolt/memory.md`

- "database schema survived a project reset, no migration needed": false for the current project; the tables did not exist until `setup.sql` was run on 2026-12-14.
- "Edge functions are deployed and in sync with local code": not confirmed (see section 7).
- Routing fields "UI pending": the UI is done.

## 11. Secrets inventory (names only, never commit values)

- Supabase function secrets: `VAPI_API_KEY` (set), `TELNYX_API_KEY` (set), `EXPO_ACCESS_TOKEN` (optional, not set).
- GitHub Actions secrets: `SUPABASE_ACCESS_TOKEN` (functions deploy), `EXPO_TOKEN` (EAS Update).
- **A temporary GitHub fine-grained token named `claude-push` was shared in a chat to push code. It expires 2026-12-21. Delete it: GitHub, Settings, Developer settings, Personal access tokens.**

## 12. Working with the owner

The owner works **only from a phone** (no computer, terminal or zip files) and wants instructions **one step at a time with a check after each step**. They paste screenshots to show state. Prefer changes that can be committed through GitHub or pushed by the agent, and confirm outcomes with a visible check ("you should see...").

## 13. Commands

```
npm ci
npm run typecheck                       # tsc --noEmit (edge functions are excluded)
npx deno check supabase/functions/vapi-webhook/index.ts
npx deno check supabase/functions/sync-vapi-assistant/index.ts
npm run dev                             # expo start (use Expo Go)
```
