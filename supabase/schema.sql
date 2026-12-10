/*
 * Reference snapshot of the live database schema (already applied via
 * migration create_ai_receptionist_schema).
 */

CREATE TABLE IF NOT EXISTS agent_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name text,
  telnyx_number text,
  owner_phone text,
  greeting text,
  business_hours text,
  knowledge text,
  vip_numbers text,
  missed_call_sms boolean NOT NULL DEFAULT true,
  onboarding_completed boolean NOT NULL DEFAULT false,
  agent_name text,
  first_message text,
  speaks_first text NOT NULL DEFAULT 'assistant-speaks-first',
  first_message_interruptions_enabled boolean NOT NULL DEFAULT true,
  agent_type text NOT NULL DEFAULT 'inbound',
  inbound_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  outbound_config jsonb NOT NULL DEFAULT '{}'::jsonb,
  telnyx_phone_number_id text,
  preset_package text NOT NULL DEFAULT 'balanced_pro',
  voice_provider text,
  voice_id text,
  transcriber_provider text,
  transcriber_model text,
  llm_provider text,
  llm_model text,
  knowledge_website text,
  knowledge_notes text,
  knowledge_files jsonb NOT NULL DEFAULT '[]'::jsonb,
  voice_instructions text,
  expo_push_token text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id text UNIQUE,
  caller_name text,
  caller_number text NOT NULL,
  started_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  intent text NOT NULL DEFAULT 'New Lead'
    CHECK (intent IN ('Booked', 'New Lead', 'Urgent', 'Spam')),
  summary text,
  recording_url text,
  missed boolean NOT NULL DEFAULT false,
  direction text NOT NULL DEFAULT 'inbound',
  status text NOT NULL DEFAULT 'ended',
  control_url text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS calls_status_idx ON calls (status, created_at);

CREATE TABLE IF NOT EXISTS call_transcripts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id text NOT NULL,
  speaker text NOT NULL DEFAULT 'Caller'
    CHECK (speaker IN ('Caller', 'AI Agent', 'Owner')),
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS call_transcripts_call_id_idx
  ON call_transcripts (call_id, created_at);

CREATE TABLE IF NOT EXISTS appointments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id text,
  client_name text NOT NULL,
  client_phone text NOT NULL,
  service text,
  starts_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'Confirmed'
    CHECK (status IN ('Confirmed', 'Pending', 'Cancelled')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Row Level Security (single-tenant, no sign-in: anon-key client by design)

ALTER TABLE agent_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE calls ENABLE ROW LEVEL SECURITY;
ALTER TABLE call_transcripts ENABLE ROW LEVEL SECURITY;
ALTER TABLE appointments ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON agent_settings TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON calls TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON call_transcripts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON appointments TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON agent_settings TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON calls TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON call_transcripts TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON appointments TO service_role;

DROP POLICY IF EXISTS "settings_read" ON agent_settings;
CREATE POLICY "settings_read" ON agent_settings FOR SELECT
TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "settings_insert" ON agent_settings;
CREATE POLICY "settings_insert" ON agent_settings FOR INSERT
TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "settings_update" ON agent_settings;
CREATE POLICY "settings_update" ON agent_settings FOR UPDATE
TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "settings_delete" ON agent_settings;
CREATE POLICY "settings_delete" ON agent_settings FOR DELETE
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "calls_read" ON calls;
CREATE POLICY "calls_read" ON calls FOR SELECT
TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "calls_insert" ON calls;
CREATE POLICY "calls_insert" ON calls FOR INSERT
TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "calls_update" ON calls;
CREATE POLICY "calls_update" ON calls FOR UPDATE
TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "calls_delete" ON calls;
CREATE POLICY "calls_delete" ON calls FOR DELETE
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "transcripts_read" ON call_transcripts;
CREATE POLICY "transcripts_read" ON call_transcripts FOR SELECT
TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "transcripts_insert" ON call_transcripts;
CREATE POLICY "transcripts_insert" ON call_transcripts FOR INSERT
TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "transcripts_update" ON call_transcripts;
CREATE POLICY "transcripts_update" ON call_transcripts FOR UPDATE
TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "transcripts_delete" ON call_transcripts;
CREATE POLICY "transcripts_delete" ON call_transcripts FOR DELETE
TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "appointments_read" ON appointments;
CREATE POLICY "appointments_read" ON appointments FOR SELECT
TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "appointments_insert" ON appointments;
CREATE POLICY "appointments_insert" ON appointments FOR INSERT
TO anon, authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "appointments_update" ON appointments;
CREATE POLICY "appointments_update" ON appointments FOR UPDATE
TO anon, authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "appointments_delete" ON appointments;
CREATE POLICY "appointments_delete" ON appointments FOR DELETE
TO anon, authenticated USING (true);

-- Realtime

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'call_transcripts'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE call_transcripts;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'calls'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE calls;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND tablename = 'appointments'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE appointments;
  END IF;
END $$;
