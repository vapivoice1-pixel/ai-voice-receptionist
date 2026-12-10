/*
# Onboarding, dual wrapper (inbound/outbound), presets & dynamic variables

1. Plain-English summary
   Extends the AI receptionist app with: a 3-minute onboarding wizard flag,
   two separate agent configurations (inbound receptionist vs outbound calling
   agent) sharing one Telnyx number, 1-tap voice/transcriber/LLM preset
   packages, a dynamic variables system, voicemail detection for outbound
   calls, and knowledge-source storage (website/FAQ/file/voice notes) used to
   generate the AI prompt.

2. Modified Tables — `agent_settings` new columns
   Onboarding & identity:
   - `onboarding_completed` boolean default false
   - `agent_name` text (display name of the assistant)
   - `first_message` text (first line greeting)
   - `speaks_first` text default 'assistant-speaks-first'
   - `first_message_interruptions_enabled` boolean default true
   Dual wrapper:
   - `agent_type` text default 'inbound' ('inbound' | 'outbound') — which
     wrapper the form is currently editing
   - `inbound_config` jsonb — inbound wrapper settings (24/7 answering, VIP,
     missed-call SMS, booking rules, greeting/prompt, preset, variables)
   - `outbound_config` jsonb — outbound wrapper settings (follow-ups, quick
     dialer defaults, voicemail detection + message, greeting/prompt, preset,
     variables)
   Shared config:
   - `telnyx_phone_number_id` text — Telnyx phone number ID shared by both
   Preset packages (1-tap voice+transcriber+LLM):
   - `preset_package` text default 'balanced_pro'
   - `voice_provider`, `voice_id`, `transcriber_provider`, `transcriber_model`,
     `llm_provider`, `llm_model` text (nullable)
   Knowledge builder:
   - `knowledge_website` text — scanned website URL
   - `knowledge_notes` text — pasted FAQs/hours text
   - `knowledge_files` jsonb default '[]' — uploaded file summaries
   - `voice_instructions` text — dictated instructions

3. Security
   - No change to RLS: existing anon/authenticated CRUD policies already
     cover new columns (table-level grants).

4. Realtime
   - No change; agent_settings is not in the realtime publication (app polls/
     refetches; transcript/calls realtime unaffected).

5. Idempotency
   - All column additions run inside DO blocks checking information_schema,
     so re-running is safe.
*/

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='onboarding_completed') THEN
    ALTER TABLE agent_settings ADD COLUMN onboarding_completed boolean NOT NULL DEFAULT false;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='agent_name') THEN
    ALTER TABLE agent_settings ADD COLUMN agent_name text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='first_message') THEN
    ALTER TABLE agent_settings ADD COLUMN first_message text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='speaks_first') THEN
    ALTER TABLE agent_settings ADD COLUMN speaks_first text NOT NULL DEFAULT 'assistant-speaks-first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='first_message_interruptions_enabled') THEN
    ALTER TABLE agent_settings ADD COLUMN first_message_interruptions_enabled boolean NOT NULL DEFAULT true;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='agent_type') THEN
    ALTER TABLE agent_settings ADD COLUMN agent_type text NOT NULL DEFAULT 'inbound';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='inbound_config') THEN
    ALTER TABLE agent_settings ADD COLUMN inbound_config jsonb NOT NULL DEFAULT '{}'::jsonb;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='outbound_config') THEN
    ALTER TABLE agent_settings ADD COLUMN outbound_config jsonb NOT NULL DEFAULT '{}'::jsonb;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='telnyx_phone_number_id') THEN
    ALTER TABLE agent_settings ADD COLUMN telnyx_phone_number_id text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='preset_package') THEN
    ALTER TABLE agent_settings ADD COLUMN preset_package text NOT NULL DEFAULT 'balanced_pro';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='voice_provider') THEN
    ALTER TABLE agent_settings ADD COLUMN voice_provider text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='voice_id') THEN
    ALTER TABLE agent_settings ADD COLUMN voice_id text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='transcriber_provider') THEN
    ALTER TABLE agent_settings ADD COLUMN transcriber_provider text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='transcriber_model') THEN
    ALTER TABLE agent_settings ADD COLUMN transcriber_model text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='llm_provider') THEN
    ALTER TABLE agent_settings ADD COLUMN llm_provider text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='llm_model') THEN
    ALTER TABLE agent_settings ADD COLUMN llm_model text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='knowledge_website') THEN
    ALTER TABLE agent_settings ADD COLUMN knowledge_website text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='knowledge_notes') THEN
    ALTER TABLE agent_settings ADD COLUMN knowledge_notes text;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='knowledge_files') THEN
    ALTER TABLE agent_settings ADD COLUMN knowledge_files jsonb NOT NULL DEFAULT '[]'::jsonb;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='agent_settings' AND column_name='voice_instructions') THEN
    ALTER TABLE agent_settings ADD COLUMN voice_instructions text;
  END IF;
END $$;