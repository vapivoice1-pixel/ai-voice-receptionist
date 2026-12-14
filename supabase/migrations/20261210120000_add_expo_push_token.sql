/*
# Add expo_push_token to agent_settings

1. Modified Tables
- `agent_settings`: new nullable `expo_push_token` text column. The app stores the
  owner's Expo push token here after onboarding; `vapi-webhook` reads it to send
  push notifications (incoming call, missed / after-hours call, booked appointment).

2. Security
- No change: RLS, policies and grants are untouched. The column inherits the table's
  existing anon/authenticated/service_role grants.

3. Notes
- Idempotent: only adds the column if it does not already exist.
*/

ALTER TABLE agent_settings ADD COLUMN IF NOT EXISTS expo_push_token text;
