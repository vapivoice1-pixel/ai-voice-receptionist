import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { PRESET_PACKAGES } from './presets';
import { cacheRead, cacheWrite, queryWithRetry } from './resilient';
import type { AgentSettings, WrapperConfig } from './types';

const SETTINGS_ID = '00000000-0000-0000-0000-000000000001';
const CACHE_KEY = 'agent_settings_cache';
const DRAFT_KEY = 'agent_settings_draft';

export function defaultWrapperConfig(type: 'inbound' | 'outbound', presetId: string): WrapperConfig {
  const preset = PRESET_PACKAGES.find((p) => p.id === presetId) ?? PRESET_PACKAGES[0];
  return {
    greeting: '',
    systemPrompt: '',
    preset_package: preset.id,
    voice_provider: preset.voiceProvider,
    voice_id: preset.voiceId,
    transcriber_provider: preset.transcriberProvider,
    transcriber_model: preset.transcriberModel,
    llm_provider: preset.llmProvider,
    llm_model: preset.llmModel,
    variables: [],
    ...(type === 'inbound'
      ? {
          answer_247: true,
          routing_mode: '24_7' as const,
          schedule_days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          schedule_start: '09:00',
          schedule_end: '17:00',
          schedule_timezone: 'America/Los_Angeles',
          vip_bypass: true,
          missed_call_sms: true,
          booking_rules: '',
        }
      : {
          followups_enabled: true,
          voicemail_detection: true,
          voicemail_action: 'leave_message' as const,
          voicemail_message:
            'Hi {{customer_name}}, this is {{business_name}} calling back about {{callback_reason}}. Please call us back at your convenience — thank you!',
        }),
  };
}

function blankSettings(): AgentSettings {
  return {
    id: SETTINGS_ID,
    business_name: '',
    telnyx_number: '',
    telnyx_phone_number_id: '',
    owner_phone: '',
    greeting: '',
    business_hours: '',
    knowledge: '',
    vip_numbers: '',
    missed_call_sms: true,
    onboarding_completed: false,
    agent_name: '',
    first_message: '',
    speaks_first: 'assistant-speaks-first',
    first_message_interruptions_enabled: true,
    agent_type: 'inbound',
    inbound_config: defaultWrapperConfig('inbound', 'balanced_pro'),
    outbound_config: defaultWrapperConfig('outbound', 'balanced_pro'),
    preset_package: 'balanced_pro',
    voice_provider: null,
    voice_id: null,
    transcriber_provider: null,
    transcriber_model: null,
    llm_provider: null,
    llm_model: null,
    knowledge_website: '',
    knowledge_notes: '',
    knowledge_files: [],
    voice_instructions: '',
    expo_push_token: null,
    updated_at: new Date().toISOString(),
  };
}

function merge(raw: string | null): AgentSettings | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AgentSettings>;
    const base = blankSettings();
    return { ...base, ...parsed } as AgentSettings;
  } catch {
    return null;
  }
}

/**
 * Loads the singleton agent_settings row with retries, a cached offline
 * fallback, and a local draft store so failed saves are never lost.
 */
export function useAgentSettings() {
  const [settings, setSettings] = useState<AgentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const draftRef = useRef<Partial<AgentSettings>>({});
  const loadedRef = useRef(false);

  const apply = useCallback((base: AgentSettings | null): AgentSettings => {
    const merged = { ...(base ?? blankSettings()), ...draftRef.current } as AgentSettings;
    return { ...merged, id: SETTINGS_ID };
  }, []);

  const persistDraft = useCallback(async () => {
    await cacheWrite(DRAFT_KEY, draftRef.current);
  }, []);

  const load = useCallback(
    async ({ silent }: { silent?: boolean } = {}) => {
      if (!silent) setLoading(true);
      if (Object.keys(draftRef.current).length === 0) {
        draftRef.current = (await cacheRead<Partial<AgentSettings>>(DRAFT_KEY)) ?? {};
      }

      const { data, error: err } = await queryWithRetry<AgentSettings>(() =>
        supabase.from('agent_settings').select('*').eq('id', SETTINGS_ID).maybeSingle()
      );

      if (err) {
        // Offline / failing: fall back to cache + draft so the UI still works
        const cached = merge(await AsyncStorage.getItem(CACHE_KEY));
        if (cached || Object.keys(draftRef.current).length > 0) {
          setSettings(apply(cached));
        }
        setError(err);
        setLoading(false);
        return;
      }

      setError(null);
      if (data) {
        const withDraft = apply(data as AgentSettings);
        setSettings(withDraft);
        AsyncStorage.setItem(CACHE_KEY, JSON.stringify(withDraft));
      } else {
        setSettings((prev) => prev ?? apply(null));
      }
      // If a previous save failed, retry it once now that we're connected
      const pending = { ...draftRef.current };
      if (Object.keys(pending).length > 0 && loadedRef.current) {
        const { error: saveErr } = await supabase
          .from('agent_settings')
          .upsert({ ...pending, id: SETTINGS_ID, updated_at: new Date().toISOString() });
        if (!saveErr) {
          draftRef.current = {};
          await persistDraft();
        }
      }
      loadedRef.current = true;
      setLoading(false);
    },
    [apply, persistDraft]
  );

  useEffect(() => {
    void load();

    const channel = supabase
      .channel('agent-settings-changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'agent_settings' },
        (payload) => {
          const row = (payload.new ?? payload.old) as AgentSettings | undefined;
          if (row && payload.eventType !== 'DELETE') {
            setSettings(apply(row as AgentSettings));
            AsyncStorage.setItem(CACHE_KEY, JSON.stringify(apply(row as AgentSettings)));
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveSettings = useCallback(
    async (patch: Partial<Omit<AgentSettings, 'id' | 'updated_at'>>): Promise<{ error: string | null }> => {
      draftRef.current = { ...draftRef.current, ...patch };
      setSettings((prev) => {
        const next = apply(prev);
        return { ...next, updated_at: new Date().toISOString() };
      });

      const { error: err } = await supabase
        .from('agent_settings')
        .upsert({ ...patch, id: SETTINGS_ID, updated_at: new Date().toISOString() });

      if (err) {
        await persistDraft();
        return { error: err.message };
      }

      for (const key of Object.keys(patch)) delete draftRef.current[key as keyof AgentSettings];
      await persistDraft();
      return { error: null };
    },
    [apply, persistDraft]
  );

  const saveWrapperConfig = useCallback(
    async (type: 'inbound' | 'outbound', config: Partial<WrapperConfig>): Promise<{ error: string | null }> => {
      const current =
        (settings?.[type === 'inbound' ? 'inbound_config' : 'outbound_config'] as
          | Partial<WrapperConfig>
          | undefined) ?? defaultWrapperConfig(type, settings?.preset_package ?? 'balanced_pro');
      const merged = {
        ...defaultWrapperConfig(type, settings?.preset_package ?? 'balanced_pro'),
        ...current,
        ...config,
      };
      return saveSettings(
        type === 'inbound'
          ? { inbound_config: merged as WrapperConfig }
          : { outbound_config: merged as WrapperConfig }
      );
    },
    [settings, saveSettings]
  );

  return { settings, loading, error, reload: load, saveSettings, saveWrapperConfig };
}
