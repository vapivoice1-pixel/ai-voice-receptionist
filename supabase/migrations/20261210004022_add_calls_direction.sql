/*
# Add direction column to calls

1. Modified Tables
- `calls`: new `direction` text column, default 'inbound', values 'inbound' or 'outbound'.
  Used by the Live Call tab to label the call as inbound (caller phoned the business)
  or outbound (agent dialed out via Quick Dialer).

2. Security
- No change: RLS, policies, and grants are untouched. The column inherits the
  table's existing anon/authenticated CRUD grants.

3. Notes
- Idempotent: only adds the column if it does not already exist.
*/

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'calls' AND column_name = 'direction'
  ) THEN
    ALTER TABLE public.calls ADD COLUMN direction text NOT NULL DEFAULT 'inbound';
  END IF;
END $$;
