import { PRESET_PACKAGES, type DynamicVariable } from './presets';

export type Intent = 'Booked' | 'New Lead' | 'Urgent' | 'Spam';

export interface KnowledgeFile {
  name: string;
  summary: string;
}

export interface WrapperConfig {
  greeting: string;
  systemPrompt: string;
  preset_package: string;
  voice_provider: string | null;
  voice_id: string | null;
  // voice tuning (set from the Voice Picker)
  voice_speed?: number;
  voice_language?: 'en' | 'es' | 'multi';
  background_sound?: 'off' | 'office' | 'default' | 'custom';
  /** https URL of an audio file, used when background_sound is 'custom'. */
  background_sound_url?: string;
  transcriber_provider: string | null;
  transcriber_model: string | null;
  llm_provider: string | null;
  llm_model: string | null;
  variables: DynamicVariable[];
  // inbound-specific
  answer_247?: boolean;
  routing_mode?: '24_7' | 'scheduled' | 'after_hours' | 'missed_overflow';
  schedule_days?: string[];
  schedule_start?: string;
  schedule_end?: string;
  schedule_timezone?: string;
  vip_bypass?: boolean;
  missed_call_sms?: boolean;
  booking_rules?: string;
  // outbound-specific
  followups_enabled?: boolean;
  voicemail_detection?: boolean;
  voicemail_action?: 'hang_up' | 'leave_message';
  voicemail_message?: string;
}

export interface AgentSettings {
  id: string;
  business_name: string | null;
  telnyx_number: string | null;
  telnyx_phone_number_id: string | null;
  owner_phone: string | null;
  greeting: string | null;
  business_hours: string | null;
  knowledge: string | null;
  vip_numbers: string | null;
  missed_call_sms: boolean;
  onboarding_completed: boolean;
  agent_name: string | null;
  first_message: string | null;
  speaks_first: string;
  first_message_interruptions_enabled: boolean;
  agent_type: 'inbound' | 'outbound';
  inbound_config: Partial<WrapperConfig> | null;
  outbound_config: Partial<WrapperConfig> | null;
  preset_package: string;
  voice_provider: string | null;
  voice_id: string | null;
  transcriber_provider: string | null;
  transcriber_model: string | null;
  llm_provider: string | null;
  llm_model: string | null;
  knowledge_website: string | null;
  knowledge_notes: string | null;
  knowledge_files: KnowledgeFile[];
  voice_instructions: string | null;
  /** Expo push token of the owner's device (set by the app, read by vapi-webhook). */
  expo_push_token: string | null;
  updated_at: string;
}

export interface Call {
  id: string;
  call_id: string | null;
  caller_name: string | null;
  caller_number: string;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number | null;
  intent: Intent;
  summary: string | null;
  recording_url: string | null;
  missed: boolean;
  created_at: string;
}

export interface TranscriptLine {
  id: string;
  call_id: string;
  speaker: 'Caller' | 'AI Agent' | 'Owner';
  text: string;
  created_at: string;
}

export interface Appointment {
  id: string;
  call_id: string | null;
  client_name: string;
  client_phone: string;
  service: string | null;
  starts_at: string;
  status: 'Confirmed' | 'Pending' | 'Cancelled';
  created_at: string;
}

export function formatDuration(totalSeconds: number | null | undefined): string {
  const s = Math.max(0, Math.floor(totalSeconds ?? 0));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h ${m % 60}m`;
  }
  return `${m}:${sec.toString().padStart(2, '0')}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatAppointmentTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function presetById(id: string) {
  return PRESET_PACKAGES.find((p) => p.id === id) ?? PRESET_PACKAGES[0];
}
