export interface PresetPackage {
  id: string;
  name: string;
  tagline: string;
  voiceProvider: string;
  voiceId: string;
  transcriberProvider: string;
  transcriberModel: string;
  llmProvider: string;
  llmModel: string;
}

export const PRESET_PACKAGES: PresetPackage[] = [
  {
    id: 'balanced_pro',
    name: 'Balanced Pro',
    tagline: 'Natural voice, smart & quick — great default',
    voiceProvider: '11labs',
    voiceId: 'sarah',
    transcriberProvider: 'deepgram',
    transcriberModel: 'nova-2',
    llmProvider: 'openai',
    llmModel: 'gpt-4o-mini',
  },
  {
    id: 'ultra_fast',
    name: 'Ultra-Fast Dispatch',
    tagline: 'Lowest latency for high-pace answering',
    voiceProvider: 'cartesia',
    voiceId: 'sonic-english',
    transcriberProvider: 'deepgram',
    transcriberModel: 'nova-2',
    llmProvider: 'google',
    llmModel: 'gemini-2.0-flash',
  },
  {
    id: 'executive',
    name: 'Executive / Professional',
    tagline: 'Calm, polished presence for premium clients',
    voiceProvider: '11labs',
    voiceId: 'rachel',
    transcriberProvider: 'deepgram',
    transcriberModel: 'nova-2',
    llmProvider: 'anthropic',
    llmModel: 'claude-3-5-sonnet',
  },
  {
    id: 'high_volume',
    name: 'High-Volume Outbound',
    tagline: 'Turbo voice for large outbound campaigns',
    voiceProvider: '11labs',
    voiceId: 'turbo-flash',
    transcriberProvider: 'deepgram',
    transcriberModel: 'nova-2',
    llmProvider: 'openai',
    llmModel: 'gpt-4o-mini',
  },
];

export const VOICE_PREVIEWS: Record<string, string> = {
  balanced_pro: 'Hi, thanks for calling! How can I help you today?',
  ultra_fast: 'Thanks for calling — one moment and I will have you sorted.',
  executive: 'Good afternoon, thank you for calling. How may I assist you?',
  high_volume: 'Hi there! Just calling with a quick follow-up for you.',
};

export const INDUSTRY_AUDIO_DEFAULTS = {
  waitSeconds: 0.4,
  bargeInPreset: 'medium' as const,
  voiceSpeed: 1.0,
};

export interface DynamicVariable {
  key: string;
  fallback: string;
}

export const PRESET_VARIABLES: DynamicVariable[] = [
  { key: 'customer_name', fallback: 'there' },
  { key: 'business_name', fallback: 'our team' },
  { key: 'appointment_time', fallback: 'your scheduled time' },
  { key: 'service_type', fallback: 'your service' },
  { key: 'callback_reason', fallback: 'a quick follow-up' },
];

export interface Carrier {
  id: string;
  name: string;
  code: string;
  note: string;
}

export const CARRIERS: Carrier[] = [
  { id: 'att', name: 'AT&T', code: '*72', note: 'Dial *72 then the number to forward; *73 to cancel' },
  { id: 'verizon', name: 'Verizon', code: '*72', note: 'Dial *72 then the number; *73 to cancel' },
  { id: 'tmobile', name: 'T-Mobile', code: '**21*', note: 'Dial **21*NUMBER# to forward; ##21# to cancel' },
];
