import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  Bot,
  CalendarClock,
  Check,
  ChevronRight,
  Clock,
  Globe,
  Library,
  MessageSquare,
  Mic,
  Minus,
  Moon,
  Phone,
  PhoneMissed,
  PhoneOutgoing,
  Plus,
  RefreshCcw,
  RotateCcw,
  Save,
  Timer,
  X,
} from 'lucide-react-native';
import { colors, font, radius, spacing } from '@/lib/theme';
import { supabase } from '@/lib/supabase';
import {
  useAgentSettings,
  defaultWrapperConfig,
} from '@/lib/useAgentSettings';
import { CARRIERS, PRESET_PACKAGES, type DynamicVariable } from '@/lib/presets';
import { RetryBanner } from '@/components/RetryBanner';
import {
  VoiceMetrics,
  VoicePickerModal,
  findVoice,
  voiceBadgeLabel,
  voiceSelectionToConfig,
  type VoiceSelection,
} from '@/components/VoicePickerModal';
import type { IndustryTemplate } from '@/lib/industryTemplates';
import type { WrapperConfig } from '@/lib/types';
import { TemplateLibraryModal } from './template-library';
import { VariablesManager, insertVariable } from './variables-manager';
import { QuickDialer } from './quick-dialer';

type WrapperType = 'inbound' | 'outbound';
type RoutingMode = '24_7' | 'scheduled' | 'after_hours' | 'missed_overflow';

/** What sync-vapi-assistant reports about connecting the Telnyx number to Vapi. */
type PhoneConnect = {
  ok: boolean;
  skipped?: boolean;
  action?: 'imported' | 'updated';
  number?: string;
  routes_to?: 'assistant' | 'webhook';
  error?: string;
};

const DAY_KEYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const DEFAULT_DAYS: string[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const DEFAULT_START = '09:00';
const DEFAULT_END = '17:00';
const DEFAULT_TIMEZONE = 'America/Los_Angeles';

const ROUTING_MODES: Array<{
  value: RoutingMode;
  label: string;
  sub: string;
  Icon: typeof Phone;
}> = [
  { value: '24_7', label: '24/7', sub: 'AI answers every call, any hour', Icon: Phone },
  {
    value: 'scheduled',
    label: 'Scheduled Hours Only',
    sub: 'AI answers only inside your window',
    Icon: CalendarClock,
  },
  {
    value: 'after_hours',
    label: 'After Hours Only',
    sub: 'AI answers only outside business hours',
    Icon: Moon,
  },
  {
    value: 'missed_overflow',
    label: 'Missed / Overflow Only',
    sub: 'AI catches calls nobody picked up',
    Icon: PhoneMissed,
  },
];

const TIMEZONE_CHIPS: Array<{ id: string; label: string }> = [
  { id: 'America/Los_Angeles', label: 'Pacific' },
  { id: 'America/Denver', label: 'Mountain' },
  { id: 'America/Phoenix', label: 'Arizona' },
  { id: 'America/Chicago', label: 'Central' },
  { id: 'America/New_York', label: 'Eastern' },
  { id: 'America/Anchorage', label: 'Alaska' },
  { id: 'Pacific/Honolulu', label: 'Hawaii' },
  { id: 'Europe/London', label: 'London' },
  { id: 'UTC', label: 'UTC' },
];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** '17:00' -> minutes since midnight, or null when malformed. */
function hhmmToMinutes(v: string | undefined | null): number | null {
  if (!v) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

function minutesToHhmm(total: number): string {
  const t = ((total % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`;
}

/** '17:00' -> '5:00 PM' */
function formatTime12(v: string): string {
  const mins = hhmmToMinutes(v);
  if (mins === null) return v;
  const h24 = Math.floor(mins / 60);
  const min = mins % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${pad2(min)} ${suffix}`;
}

/** Accepts '9', '9:30', '9am', '9:30 pm', '17:00', '0930' and returns 'HH:MM'. */
function parseTimeInput(raw: string): string | null {
  const s = raw.trim().toLowerCase().replace(/\./g, '');
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*(am|pm|a|p)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  const meridiem = m[3];
  if (min > 59) return null;
  if (meridiem) {
    if (h < 1 || h > 12) return null;
    if (meridiem.startsWith('p') && h !== 12) h += 12;
    if (meridiem.startsWith('a') && h === 12) h = 0;
  } else if (h > 23) {
    return null;
  }
  return `${pad2(h)}:${pad2(min)}`;
}

function describeDays(days: string[]): string {
  const picked = DAY_KEYS.filter((d) => days.includes(d));
  if (picked.length === 0) return 'no days';
  if (picked.length === 7) return 'every day';
  const runs: string[] = [];
  let i = 0;
  while (i < picked.length) {
    let j = i;
    while (j + 1 < picked.length && DAY_KEYS.indexOf(picked[j + 1]) === DAY_KEYS.indexOf(picked[j]) + 1) {
      j += 1;
    }
    runs.push(j - i >= 2 ? `${picked[i]}–${picked[j]}` : picked.slice(i, j + 1).join(', '));
    i = j + 1;
  }
  return runs.join(', ');
}

/**
 * routing_mode is the source of truth. A config that predates it falls back to
 * the legacy "Answer Calls 24/7" toggle. This mirrors the edge functions.
 */
function resolveRoutingMode(cfg: Partial<WrapperConfig>): RoutingMode {
  const mode = cfg.routing_mode;
  if (mode === '24_7' || mode === 'scheduled' || mode === 'after_hours' || mode === 'missed_overflow') {
    return mode;
  }
  return cfg.answer_247 === false ? 'scheduled' : '24_7';
}

/** Fills schedule defaults and keeps answer_247 in lockstep with routing_mode. */
function normalizeRouting(cfg: Partial<WrapperConfig>): Partial<WrapperConfig> {
  const mode = resolveRoutingMode(cfg);
  const days = Array.isArray(cfg.schedule_days)
    ? DAY_KEYS.filter((d) => cfg.schedule_days!.includes(d))
    : DEFAULT_DAYS;
  return {
    ...cfg,
    routing_mode: mode,
    answer_247: mode === '24_7',
    schedule_days: days,
    schedule_start: hhmmToMinutes(cfg.schedule_start) !== null ? cfg.schedule_start : DEFAULT_START,
    schedule_end: hhmmToMinutes(cfg.schedule_end) !== null ? cfg.schedule_end : DEFAULT_END,
    schedule_timezone: cfg.schedule_timezone || DEFAULT_TIMEZONE,
  };
}

function routingSignature(cfg: Partial<WrapperConfig>): string {
  const n = normalizeRouting(cfg);
  return JSON.stringify([
    n.routing_mode,
    n.schedule_days,
    n.schedule_start,
    n.schedule_end,
    n.schedule_timezone,
  ]);
}

function validateRouting(cfg: Partial<WrapperConfig>): string | null {
  const n = normalizeRouting(cfg);
  if (n.routing_mode !== 'scheduled' && n.routing_mode !== 'after_hours') return null;
  if (!n.schedule_days || n.schedule_days.length === 0) {
    return 'Pick at least one day for the call routing schedule.';
  }
  if (n.schedule_start === n.schedule_end) {
    return 'Start and end time must be different.';
  }
  if (!n.schedule_timezone || !isValidTimeZone(n.schedule_timezone)) {
    return `"${n.schedule_timezone}" is not a valid time zone. Use a name like America/Los_Angeles.`;
  }
  return null;
}

function describeRouting(cfg: Partial<WrapperConfig>): string {
  const n = normalizeRouting(cfg);
  const window = `${describeDays(n.schedule_days ?? [])}, ${formatTime12(n.schedule_start ?? DEFAULT_START)} – ${formatTime12(
    n.schedule_end ?? DEFAULT_END
  )} (${n.schedule_timezone})`;
  switch (n.routing_mode) {
    case 'scheduled':
      return `AI answers only ${window}. Calls outside that window are ended politely and logged as missed.`;
    case 'after_hours':
      return `Business hours are ${window}. AI answers only outside them; calls during business hours are ended politely and logged.`;
    case 'missed_overflow':
      return 'AI only picks up calls that reach your Vapi number after your phone went unanswered. Every one is logged and triggers the missed-call text.';
    default:
      return 'AI answers every call, any hour.';
  }
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function Toggle({
  label,
  sub,
  value,
  onChange,
}: {
  label: string;
  sub?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.toggleRow}>
      <View style={styles.flex}>
        <Text style={styles.toggleLabel}>{label}</Text>
        {sub ? <Text style={styles.toggleSub}>{sub}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.accentDim }}
        thumbColor={value ? colors.accent : colors.textDim}
      />
    </View>
  );
}

function RoutingModeSelector({
  value,
  onChange,
}: {
  value: RoutingMode;
  onChange: (mode: RoutingMode) => void;
}) {
  return (
    <View style={styles.modeGrid}>
      {ROUTING_MODES.map(({ value: mode, label, sub, Icon }) => {
        const active = value === mode;
        return (
          <Pressable
            key={mode}
            onPress={() => onChange(mode)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            style={({ pressed }) => [
              styles.modeCard,
              active && styles.modeCardActive,
              pressed && styles.pressed,
            ]}
          >
            <Icon color={active ? colors.accent : colors.textDim} size={18} />
            <Text style={[styles.modeLabel, active && styles.modeLabelActive]}>{label}</Text>
            <Text style={styles.modeSub}>{sub}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function DayToggles({
  days,
  onChange,
}: {
  days: string[];
  onChange: (days: string[]) => void;
}) {
  return (
    <View style={styles.dayRow}>
      {DAY_KEYS.map((d) => {
        const on = days.includes(d);
        return (
          <Pressable
            key={d}
            onPress={() => onChange(DAY_KEYS.filter((k) => (k === d ? !on : days.includes(k))))}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [styles.dayChip, on && styles.dayChipOn, pressed && styles.pressed]}
          >
            <Text style={[styles.dayChipText, on && styles.dayChipTextOn]}>{d}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function TimeField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [text, setText] = useState(formatTime12(value));
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setText(formatTime12(value));
    setInvalid(false);
  }, [value]);

  const commit = () => {
    const parsed = parseTimeInput(text);
    if (!parsed) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setText(formatTime12(parsed));
    if (parsed !== value) onChange(parsed);
  };

  const step = (deltaMinutes: number) => {
    const base = hhmmToMinutes(value) ?? hhmmToMinutes(DEFAULT_START) ?? 540;
    onChange(minutesToHhmm(base + deltaMinutes));
  };

  return (
    <View style={styles.flex}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <View style={[styles.timeBox, invalid && styles.timeBoxInvalid]}>
        <Pressable
          onPress={() => step(-15)}
          hitSlop={8}
          accessibilityLabel={`${label} 15 minutes earlier`}
          style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
        >
          <Minus color={colors.accent} size={14} />
        </Pressable>
        <TextInput
          style={styles.timeInput}
          value={text}
          onChangeText={setText}
          onEndEditing={commit}
          onSubmitEditing={commit}
          placeholder="9:00 AM"
          placeholderTextColor={colors.textDim}
          autoCapitalize="characters"
          autoCorrect={false}
          selectTextOnFocus
        />
        <Pressable
          onPress={() => step(15)}
          hitSlop={8}
          accessibilityLabel={`${label} 15 minutes later`}
          style={({ pressed }) => [styles.stepBtn, pressed && styles.pressed]}
        >
          <Plus color={colors.accent} size={14} />
        </Pressable>
      </View>
      {invalid ? <Text style={styles.fieldError}>Use a time like 9:00 AM or 17:30</Text> : null}
    </View>
  );
}

function TimeZoneField({
  value,
  onChange,
}: {
  value: string;
  onChange: (tz: string) => void;
}) {
  const [text, setText] = useState(value);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setText(value);
    setInvalid(false);
  }, [value]);

  const commit = () => {
    const candidate = text.trim();
    if (!candidate || !isValidTimeZone(candidate)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (candidate !== value) onChange(candidate);
  };

  return (
    <View>
      <Text style={styles.fieldLabel}>Time Zone</Text>
      <View style={styles.tzWrap}>
        {TIMEZONE_CHIPS.map((tz) => {
          const on = value === tz.id;
          return (
            <Pressable
              key={tz.id}
              onPress={() => onChange(tz.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.tzChip, on && styles.tzChipOn, pressed && styles.pressed]}
            >
              <Text style={[styles.tzChipText, on && styles.tzChipTextOn]}>{tz.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={[styles.inputIconBox, invalid && styles.timeBoxInvalid]}>
        <Globe color={colors.textDim} size={16} />
        <TextInput
          style={styles.inputInner}
          value={text}
          onChangeText={setText}
          onEndEditing={commit}
          onSubmitEditing={commit}
          placeholder={DEFAULT_TIMEZONE}
          placeholderTextColor={colors.textDim}
          autoCapitalize="none"
          autoCorrect={false}
        />
      </View>
      {invalid ? (
        <Text style={styles.fieldError}>Not a valid time zone. Try America/New_York or Europe/Paris.</Text>
      ) : null}
    </View>
  );
}

function VoiceCard({
  provider,
  voiceId,
  onChange,
}: {
  provider: string | null | undefined;
  voiceId: string | null | undefined;
  onChange: () => void;
}) {
  const voice = findVoice(provider, voiceId);
  // Unset voice resolves to Clara; a custom/cloned id keeps showing its id.
  const name = voice ? voice.name : (voiceId ?? '').trim() || 'Clara';
  return (
    <View style={styles.voiceCard}>
      <View style={styles.voiceCardTop}>
        <View style={styles.voiceAvatar}>
          <Mic color={colors.accent} size={18} />
        </View>
        <View style={styles.flex}>
          <View style={styles.voiceNameRow}>
            <Text style={styles.voiceName} numberOfLines={1}>
              {name}
            </Text>
            <View style={styles.versionBadge}>
              <Text style={styles.versionBadgeText}>{voiceBadgeLabel(voice, provider)}</Text>
            </View>
          </View>
          <VoiceMetrics voice={voice} />
        </View>
      </View>
      <Pressable
        onPress={onChange}
        accessibilityRole="button"
        accessibilityLabel="Change voice"
        style={({ pressed }) => [styles.changeVoiceBtn, pressed && styles.pressed]}
      >
        <Text style={styles.changeVoiceText}>Change Voice</Text>
      </Pressable>
    </View>
  );
}

function PresetSheet({
  visible,
  selected,
  onSelect,
  onClose,
}: {
  visible: boolean;
  selected: string;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.sheetBackdrop} onPress={onClose} accessibilityLabel="Close preset picker" />
      <View style={styles.sheet}>
        <View style={styles.sheetHeader}>
          <Text style={styles.sheetTitle}>Preset Package</Text>
          <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
            <X color={colors.textDim} size={18} />
          </Pressable>
        </View>
        <Text style={styles.sheetNote}>
          A preset sets the voice, speech recognition and AI model together. You can still change the
          voice afterwards with Change Voice.
        </Text>
        {PRESET_PACKAGES.map((p) => {
          const on = p.id === selected;
          return (
            <Pressable
              key={p.id}
              onPress={() => {
                onSelect(p.id);
                onClose();
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              style={({ pressed }) => [styles.sheetRow, on && styles.sheetRowOn, pressed && styles.pressed]}
            >
              <View style={styles.flex}>
                <Text style={styles.sheetRowName}>{p.name}</Text>
                <Text style={styles.sheetRowTag}>{p.tagline}</Text>
              </View>
              {on ? <Check color={colors.accent} size={16} /> : null}
            </Pressable>
          );
        })}
      </View>
    </Modal>
  );
}

export default function AgentSetupScreen() {
  const { settings, loading, error, reload, saveSettings, saveWrapperConfig } = useAgentSettings();
  const [wrapper, setWrapper] = useState<WrapperType>(settings?.agent_type ?? 'inbound');
  const [config, setConfig] = useState<Partial<WrapperConfig>>({});
  const [libraryVisible, setLibraryVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [syncWarning, setSyncWarning] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectStatus, setConnectStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [voicePickerVisible, setVoicePickerVisible] = useState(false);
  const [presetSheetVisible, setPresetSheetVisible] = useState(false);

  // Re-seed the form only when the stored wrapper config actually changes (or the
  // wrapper tab switches). Typing in shared fields (business name, phone…) updates
  // `settings` on every keystroke and must not wipe unsaved routing edits.
  const hasSettings = !!settings;
  const storedWrapperJson = JSON.stringify(
    (wrapper === 'inbound' ? settings?.inbound_config : settings?.outbound_config) ?? null
  );
  const storedPreset = settings?.preset_package;

  useEffect(() => {
    if (!settings) return;
    const stored = wrapper === 'inbound' ? settings.inbound_config : settings.outbound_config;
    const merged = { ...defaultWrapperConfig(wrapper, settings.preset_package), ...(stored ?? {}) };
    setConfig(wrapper === 'inbound' ? normalizeRouting(merged) : merged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSettings, storedWrapperJson, storedPreset, wrapper]);

  const set = useCallback(
    <K extends keyof WrapperConfig>(key: K, value: WrapperConfig[K]) =>
      setConfig((c) => ({ ...c, [key]: value })),
    []
  );

  const setRoutingMode = useCallback((mode: RoutingMode) => {
    setConfig((c) => normalizeRouting({ ...c, routing_mode: mode }));
  }, []);

  // "Answer Calls 24/7" toggle <-> 4-mode selector. ON means mode 24/7; turning it
  // OFF from 24/7 falls back to Scheduled Hours Only, and from any other mode it
  // simply stays on the mode the owner already picked.
  const setAnswer247 = useCallback((on: boolean) => {
    setConfig((c) => {
      const current = resolveRoutingMode(c);
      const next: RoutingMode = on ? '24_7' : current === '24_7' ? 'scheduled' : current;
      return normalizeRouting({ ...c, routing_mode: next });
    });
  }, []);

  /**
   * Pushes the saved config to Vapi. Resolves with a problem description (or null
   * when everything synced) plus any non-fatal notes from the edge function.
   */
  const runSync = async (
    syncMode: 'inbound' | 'outbound' | 'both'
  ): Promise<{ problem: string | null; notes: string[]; phone?: PhoneConnect }> => {
    type Result = { ok?: boolean; error?: string; warnings?: string[] };
    type SyncBody = {
      error?: string;
      results?: { inbound?: Result; outbound?: Result; phone?: PhoneConnect };
    };
    try {
      const { data, error: fnError } = await supabase.functions.invoke('sync-vapi-assistant', {
        body: { mode: syncMode },
      });
      if (fnError) {
        let detail = fnError.message;
        const ctx = (fnError as { context?: Response }).context;
        if (ctx && typeof ctx.json === 'function') {
          const body = (await ctx.json().catch(() => null)) as SyncBody | null;
          detail = body?.results?.inbound?.error ?? body?.results?.outbound?.error ?? body?.error ?? detail;
        }
        return { problem: detail, notes: [] };
      }
      const results = (data as SyncBody | null)?.results;
      const notes: string[] = [];
      for (const r of [results?.inbound, results?.outbound]) {
        if (r?.warnings) notes.push(...r.warnings);
      }
      const phone = results?.phone;
      if (phone && phone.ok === false && phone.error) {
        notes.push(`Phone number not connected to Vapi: ${phone.error}`);
      }
      const failed = [results?.inbound, results?.outbound].find((r) => r && r.ok === false);
      if (failed) return { problem: failed.error ?? 'Vapi sync failed', notes, phone };
      return { problem: null, notes, phone };
    } catch (err) {
      return { problem: err instanceof Error ? err.message : 'Vapi sync unreachable', notes: [] };
    }
  };

  // Imports the Telnyx number into Vapi (if needed), points it at the inbound assistant /
  // webhook, and stores Vapi's phone number id. All of that happens in sync-vapi-assistant.
  const connectNumber = async () => {
    if (!settings?.telnyx_number?.trim()) {
      setConnectStatus({ ok: false, text: 'Enter your Telnyx Business Number first.' });
      return;
    }
    setConnecting(true);
    setConnectStatus(null);
    const { problem, phone } = await runSync('inbound');
    setConnecting(false);
    if (problem) {
      setConnectStatus({ ok: false, text: `Voice assistant sync failed: ${problem}` });
    } else if (!phone) {
      setConnectStatus({ ok: false, text: 'No answer from the server. Try again.' });
    } else if (!phone.ok) {
      setConnectStatus({ ok: false, text: phone.error ?? 'Could not connect the number.' });
    } else {
      const how =
        phone.routes_to === 'webhook'
          ? 'Calls are screened by your schedule before the AI answers.'
          : 'The AI answers every call to this number.';
      setConnectStatus({
        ok: true,
        text: `${phone.action === 'imported' ? 'Number added to Vapi and connected' : 'Number connected'}. ${how} Call it to test.`,
      });
    }
  };

  const save = async () => {
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    setSyncWarning(null);

    let toSave: Partial<WrapperConfig> = config;
    let routingChanged = false;
    if (wrapper === 'inbound') {
      const problem = validateRouting(config);
      if (problem) {
        setSaving(false);
        setSaveError(problem);
        return;
      }
      toSave = normalizeRouting(config);
      routingChanged =
        routingSignature(toSave) !== routingSignature(settings?.inbound_config ?? {});
    }

    const { error } = await saveWrapperConfig(wrapper, toSave);
    if (error) {
      setSaving(false);
      setSaveError(error);
      return;
    }

    // Routing rules live in the DB and are enforced per call by the webhook. Re-sync
    // the Vapi assistant too so its prompt knows the mode. Failure is non-fatal.
    if (wrapper === 'inbound' && routingChanged) {
      const { problem } = await runSync('inbound');
      if (problem) setSyncWarning(`Saved, but the Vapi assistant sync failed: ${problem}`);
    }

    setSaving(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  const applyTemplate = useCallback(
    (tpl: IndustryTemplate) => {
      setConfig((c) => ({
        ...c,
        systemPrompt: wrapper === 'inbound' ? tpl.inboundPrompt : tpl.outboundPrompt,
        greeting: tpl.greeting,
      }));
    },
    [wrapper]
  );

  const reRunOnboarding = async () => {
    await saveSettings({ onboarding_completed: false });
  };

  // A preset sets voice + transcriber + LLM together (reset to the preset's voice).
  // Tuning (speed, language, background) is kept. Persisted by the Save button.
  const applyPreset = (presetId: string) => {
    const preset = PRESET_PACKAGES.find((p) => p.id === presetId) ?? PRESET_PACKAGES[0];
    setConfig((c) => ({
      ...c,
      preset_package: preset.id,
      voice_provider: preset.voiceProvider,
      voice_id: preset.voiceId,
      transcriber_provider: preset.transcriberProvider,
      transcriber_model: preset.transcriberModel,
      llm_provider: preset.llmProvider,
      llm_model: preset.llmModel,
    }));
  };

  /**
   * Voice Picker "Apply": saves the voice fields (with the form's current edits for
   * this wrapper, so nothing typed is lost when the stored config re-seeds the
   * form), optionally mirrors them onto the other wrapper, then syncs Vapi.
   * Resolves with an error message to keep the picker open, or null on success.
   */
  const applyVoice = async (selection: VoiceSelection, applyToBoth: boolean): Promise<string | null> => {
    setSaveError(null);
    setSyncWarning(null);
    const voiceFields = voiceSelectionToConfig(selection);

    let toSave: Partial<WrapperConfig> = { ...config, ...voiceFields };
    if (wrapper === 'inbound') {
      const problem = validateRouting(toSave);
      if (problem) return `Fix call routing first: ${problem}`;
      toSave = normalizeRouting(toSave);
    }

    const { error: saveErr } = await saveWrapperConfig(wrapper, toSave);
    if (saveErr) return saveErr;

    if (applyToBoth) {
      const other: WrapperType = wrapper === 'inbound' ? 'outbound' : 'inbound';
      const { error: otherErr } = await saveWrapperConfig(other, voiceFields);
      if (otherErr) return `Saved ${wrapper}, but ${other} failed: ${otherErr}`;
    }

    const { problem, notes } = await runSync(applyToBoth ? 'both' : wrapper);
    if (problem) {
      setSyncWarning(`Voice saved, but the Vapi assistant sync failed: ${problem}`);
    } else if (notes.length > 0) {
      setSyncWarning(`Voice synced. ${notes.join(' ')}`);
    }
    return null;
  };

  if (loading && !settings) {
    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <ActivityIndicator color={colors.textDim} style={{ marginTop: 60 }} />
      </SafeAreaView>
    );
  }

  const variables: DynamicVariable[] = config.variables ?? [];
  const greeting = config.greeting ?? '';
  const prompt = config.systemPrompt ?? '';
  const routingMode = resolveRoutingMode(config);
  const showSchedule = routingMode === 'scheduled' || routingMode === 'after_hours';

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Agent Setup</Text>
          <Pressable
            onPress={reRunOnboarding}
            style={({ pressed }) => [styles.rerunButton, pressed && styles.pressed]}
          >
            <RotateCcw color={colors.accent} size={13} />
            <Text style={styles.rerunText}>Re-run 3-Minute Setup</Text>
          </Pressable>
        </View>

        {/* Wrapper switcher */}
        <View style={styles.switcher}>
          <Pressable
            onPress={() => setWrapper('inbound')}
            style={[styles.switchBtn, wrapper === 'inbound' && styles.switchBtnActive]}
          >
            <Phone color={wrapper === 'inbound' ? '#fff' : colors.textDim} size={15} />
            <Text style={[styles.switchText, wrapper === 'inbound' && styles.switchTextActive]}>
              Inbound Receptionist
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setWrapper('outbound')}
            style={[styles.switchBtn, wrapper === 'outbound' && styles.switchBtnActive]}
          >
            <PhoneOutgoing color={wrapper === 'outbound' ? '#fff' : colors.textDim} size={15} />
            <Text style={[styles.switchText, wrapper === 'outbound' && styles.switchTextActive]}>
              Outbound Agent
            </Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          {error ? (
            <RetryBanner
              message="Couldn't reach the server — edits are saved on this phone"
              note={error}
              onRetry={() => void reload({ silent: true })}
            />
          ) : null}
          {/* Shared business identity */}
          <Section title="Business & Numbers">
            <Text style={styles.fieldLabel}>Business Name</Text>
            <TextInput
              style={styles.input}
              value={settings?.business_name ?? ''}
              onChangeText={(v) => void saveSettings({ business_name: v })}
              placeholder="Acme Plumbing Co."
              placeholderTextColor={colors.textDim}
            />
            <Text style={styles.fieldLabel}>Telnyx Business Number</Text>
            <TextInput
              style={styles.input}
              value={settings?.telnyx_number ?? ''}
              onChangeText={(v) => void saveSettings({ telnyx_number: v })}
              placeholder="+1 555 000 1234"
              placeholderTextColor={colors.textDim}
              keyboardType="phone-pad"
            />
            <Text style={styles.fieldLabel}>Vapi Phone Number ID (filled in automatically)</Text>
            <TextInput
              style={styles.input}
              value={settings?.telnyx_phone_number_id ?? ''}
              onChangeText={(v) => void saveSettings({ telnyx_phone_number_id: v })}
              placeholder="Appears after you connect the number"
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
            />
            <Pressable
              onPress={connectNumber}
              disabled={connecting}
              accessibilityRole="button"
              accessibilityLabel="Connect number to Vapi"
              style={({ pressed }) => [styles.connectBtn, (pressed || connecting) && styles.pressed]}
            >
              {connecting ? (
                <ActivityIndicator color={colors.accent} size="small" />
              ) : (
                <Text style={styles.connectBtnText}>Connect number to Vapi</Text>
              )}
            </Pressable>
            {connectStatus ? (
              <Text style={[styles.connectNote, connectStatus.ok ? styles.connectOk : styles.connectBad]}>
                {connectStatus.text}
              </Text>
            ) : null}
            <Text style={styles.fieldLabel}>Owner Break-In Phone</Text>
            <TextInput
              style={styles.input}
              value={settings?.owner_phone ?? ''}
              onChangeText={(v) => void saveSettings({ owner_phone: v })}
              placeholder="+1 555 987 6543"
              placeholderTextColor={colors.textDim}
              keyboardType="phone-pad"
            />
          </Section>

          {/* Active voice */}
          <Section title="Voice">
            <VoiceCard
              provider={config.voice_provider}
              voiceId={config.voice_id}
              onChange={() => setVoicePickerVisible(true)}
            />
            <Pressable
              onPress={() => setPresetSheetVisible(true)}
              accessibilityRole="button"
              style={({ pressed }) => [styles.presetRow, pressed && styles.pressed]}
            >
              <View style={styles.flex}>
                <Text style={styles.presetRowLabel}>Preset Package</Text>
                <Text style={styles.presetRowValue}>
                  {PRESET_PACKAGES.find((p) => p.id === (config.preset_package ?? 'balanced_pro'))?.name ??
                    'Balanced Pro'}
                </Text>
              </View>
              <ChevronRight color={colors.textDim} size={18} />
            </Pressable>
          </Section>

          {/* Identity & greeting */}
          <Section title="Agent Identity & Greeting">
            <Text style={styles.fieldLabel}>Agent Name</Text>
            <TextInput
              style={styles.input}
              value={settings?.agent_name ?? ''}
              onChangeText={(v) => void saveSettings({ agent_name: v })}
              placeholder="Ava"
              placeholderTextColor={colors.textDim}
            />
            <Text style={styles.fieldLabel}>First Line Greeting</Text>
            <TextInput
              style={[styles.input, styles.textarea]}
              value={greeting}
              onChangeText={(v) => set('greeting', v)}
              placeholder="Thanks for calling! How can I help?"
              placeholderTextColor={colors.textDim}
              multiline
            />
            <VariablesManager
              variables={variables}
              onChange={(v) => set('variables', v)}
              onInsert={(key) => set('greeting', insertVariable(greeting, key))}
            />
            <View style={{ marginTop: spacing.md }}>
              <Toggle
                label="Who Speaks First"
                sub={settings?.speaks_first === 'assistant-waits-for-user' ? 'Assistant waits for user' : 'Assistant speaks first'}
                value={settings?.speaks_first !== 'assistant-waits-for-user'}
                onChange={(v) => void saveSettings({ speaks_first: v ? 'assistant-speaks-first' : 'assistant-waits-for-user' })}
              />
              <Toggle
                label="Allow Greeting Interruption"
                sub="Caller can barge in over the greeting"
                value={settings?.first_message_interruptions_enabled ?? true}
                onChange={(v) => void saveSettings({ first_message_interruptions_enabled: v })}
              />
            </View>
          </Section>

          {/* Wrapper-specific */}
          {wrapper === 'inbound' ? (
            <Section title="Inbound Wrapper — Call Routing">
              <Toggle
                label="Answer Calls 24/7"
                sub="Agent picks up every call, any hour"
                value={routingMode === '24_7'}
                onChange={setAnswer247}
              />
              <Text style={styles.fieldLabel}>Call Routing</Text>
              <RoutingModeSelector value={routingMode} onChange={setRoutingMode} />
              {showSchedule ? (
                <View style={styles.scheduleBox}>
                  <Text style={styles.scheduleTitle}>
                    {routingMode === 'scheduled' ? 'AI Active Window' : 'Business Hours (AI is off)'}
                  </Text>
                  <Text style={styles.fieldLabel}>Days</Text>
                  <DayToggles
                    days={config.schedule_days ?? DEFAULT_DAYS}
                    onChange={(days) => set('schedule_days', days)}
                  />
                  <View style={styles.timeRow}>
                    <TimeField
                      label={routingMode === 'scheduled' ? 'Start Time' : 'Opens'}
                      value={config.schedule_start ?? DEFAULT_START}
                      onChange={(v) => set('schedule_start', v)}
                    />
                    <TimeField
                      label={routingMode === 'scheduled' ? 'End Time' : 'Closes'}
                      value={config.schedule_end ?? DEFAULT_END}
                      onChange={(v) => set('schedule_end', v)}
                    />
                  </View>
                  <TimeZoneField
                    value={config.schedule_timezone || DEFAULT_TIMEZONE}
                    onChange={(tz) => set('schedule_timezone', tz)}
                  />
                </View>
              ) : null}
              <Text style={styles.routingSummary}>{describeRouting(config)}</Text>
              {routingMode === 'missed_overflow' ? (
                <Text style={styles.routingHint}>
                  Set up conditional call forwarding (no answer / busy) from your carrier to your Vapi
                  number — see Call Forwarding Shortcuts below.
                </Text>
              ) : null}
              <Toggle
                label="VIP Bypass"
                sub="VIP numbers ring straight to the owner"
                value={config.vip_bypass ?? true}
                onChange={(v) => set('vip_bypass', v)}
              />
              <Text style={styles.fieldLabel}>VIP Numbers (comma-separated)</Text>
              <TextInput
                style={styles.input}
                value={settings?.vip_numbers ?? ''}
                onChangeText={(v) => void saveSettings({ vip_numbers: v })}
                placeholder="+1 555 111 2222, +1 555 333 4444"
                placeholderTextColor={colors.textDim}
                autoCapitalize="none"
              />
              <Toggle
                label="Missed-Call Auto-SMS"
                sub="Text missed callers back automatically"
                value={config.missed_call_sms ?? true}
                onChange={(v) => set('missed_call_sms', v)}
              />
              <Text style={styles.fieldLabel}>Calendar Booking Rules</Text>
              <TextInput
                style={[styles.input, styles.textarea]}
                value={config.booking_rules ?? ''}
                onChangeText={(v) => set('booking_rules', v)}
                placeholder="Book Mon–Fri 9–5, 30-min slots, never double-book"
                placeholderTextColor={colors.textDim}
                multiline
              />
            </Section>
          ) : (
            <Section title="Outbound Wrapper — Proactive Calls">
              <Toggle
                label="Proactive Follow-Ups"
                sub="Agent can call back leads and customers"
                value={config.followups_enabled ?? true}
                onChange={(v) => set('followups_enabled', v)}
              />
              <QuickDialer
                variables={variables}
                outboundConfig={config}
                telnyxPhoneNumberId={settings?.telnyx_phone_number_id ?? null}
              />
              <View style={{ marginTop: spacing.md }}>
                <Toggle
                  label="Voicemail Detection"
                  sub="Detect live human vs answering machine"
                  value={config.voicemail_detection ?? true}
                  onChange={(v) => set('voicemail_detection', v)}
                />
              </View>
              {config.voicemail_detection ? (
                <View style={styles.vmBox}>
                  <Pressable
                    onPress={() => set('voicemail_action', 'hang_up')}
                    style={[styles.vmOption, config.voicemail_action !== 'hang_up' && styles.vmOptionOff]}
                  >
                    <X color={config.voicemail_action === 'hang_up' ? '#fff' : colors.textDim} size={14} />
                    <Text
                      style={[
                        styles.vmOptionText,
                        config.voicemail_action === 'hang_up' && styles.vmOptionTextActive,
                      ]}
                    >
                      Hang Up Automatically
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => set('voicemail_action', 'leave_message')}
                    style={[
                      styles.vmOption,
                      config.voicemail_action !== 'leave_message' && styles.vmOptionOff,
                    ]}
                  >
                    <MessageSquare
                      color={config.voicemail_action === 'leave_message' ? '#fff' : colors.textDim}
                      size={14}
                    />
                    <Text
                      style={[
                        styles.vmOptionText,
                        config.voicemail_action === 'leave_message' && styles.vmOptionTextActive,
                      ]}
                    >
                      Leave Voicemail Message
                    </Text>
                  </Pressable>
                  {config.voicemail_action === 'leave_message' ? (
                    <TextInput
                      style={[styles.input, styles.textarea, { marginTop: 8 }]}
                      value={config.voicemail_message ?? ''}
                      onChangeText={(v) => set('voicemail_message', v)}
                      placeholder="Hi {{customer_name}}, this is {{business_name}} calling about {{callback_reason}}…"
                      placeholderTextColor={colors.textDim}
                      multiline
                    />
                  ) : null}
                </View>
              ) : null}
            </Section>
          )}

          {/* Prompt + knowledge */}
          <Section title="System Prompt & Knowledge">
            <Pressable
              onPress={() => setLibraryVisible(true)}
              style={({ pressed }) => [styles.libraryButton, pressed && styles.pressed]}
            >
              <Library color={colors.accent} size={16} />
              <Text style={styles.libraryText}>Browse 50+ Business Templates</Text>
            </Pressable>
            <Text style={styles.fieldLabel}>System Prompt</Text>
            <TextInput
              style={[styles.input, styles.tall]}
              value={prompt}
              onChangeText={(v) => set('systemPrompt', v)}
              placeholder="You are the receptionist for…"
              placeholderTextColor={colors.textDim}
              multiline
            />
            <VariablesManager
              variables={variables}
              onChange={(v) => set('variables', v)}
              onInsert={(key) => set('systemPrompt', insertVariable(prompt, key))}
            />
            <Text style={styles.fieldLabel}>Business Hours</Text>
            <View style={styles.inputIconBox}>
              <Clock color={colors.textDim} size={16} />
              <TextInput
                style={styles.inputInner}
                value={settings?.business_hours ?? ''}
                onChangeText={(v) => void saveSettings({ business_hours: v })}
                placeholder="Mon–Fri 9:00 AM – 5:00 PM"
                placeholderTextColor={colors.textDim}
              />
            </View>
            <Text style={styles.fieldLabel}>Knowledge & FAQs</Text>
            <TextInput
              style={[styles.input, styles.tall]}
              value={settings?.knowledge ?? ''}
              onChangeText={(v) => void saveSettings({ knowledge: v })}
              placeholder="Services, pricing, policies…"
              placeholderTextColor={colors.textDim}
              multiline
            />
            <Text style={styles.fieldLabel}>Knowledge Website</Text>
            <TextInput
              style={styles.input}
              value={settings?.knowledge_website ?? ''}
              onChangeText={(v) => void saveSettings({ knowledge_website: v })}
              placeholder="https://yourbusiness.com"
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
            />
          </Section>

          {/* Outbound VM variable hint / carrier forward */}
          <Section title="Call Forwarding Shortcuts">
            {CARRIERS.map((c) => (
              <Text key={c.id} style={styles.carrierNote}>
                {c.name}: {c.note}
              </Text>
            ))}
          </Section>

          {saveError ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{saveError}</Text>
            </View>
          ) : null}
          {syncWarning ? (
            <View style={styles.warnBox}>
              <Text style={styles.warnText}>{syncWarning}</Text>
            </View>
          ) : null}

          <Pressable
            onPress={save}
            disabled={saving}
            style={({ pressed }) => [
              styles.saveButton,
              saved && styles.saveButtonSaved,
              pressed && styles.pressed,
            ]}
          >
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : saved ? (
              <>
                <Check color="#fff" size={20} />
                <Text style={styles.saveText}>Saved</Text>
              </>
            ) : (
              <>
                <Save color="#fff" size={18} />
                <Text style={styles.saveText}>
                  Save {wrapper === 'inbound' ? 'Inbound' : 'Outbound'} Wrapper
                </Text>
              </>
            )}
          </Pressable>
        </ScrollView>

        <TemplateLibraryModal
          visible={libraryVisible}
          onClose={() => setLibraryVisible(false)}
          onUse={applyTemplate}
          initialType={wrapper}
        />
        <PresetSheet
          visible={presetSheetVisible}
          selected={config.preset_package ?? 'balanced_pro'}
          onSelect={applyPreset}
          onClose={() => setPresetSheetVisible(false)}
        />
        <VoicePickerModal
          visible={voicePickerVisible}
          onClose={() => setVoicePickerVisible(false)}
          current={config}
          wrapper={wrapper}
          onApply={applyVoice}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  headerTitle: { color: colors.text, fontFamily: font.bold, fontSize: 24 },
  rerunButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderWidth: 1,
    borderColor: colors.accentDim,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  rerunText: { color: colors.accent, fontFamily: font.semiBold, fontSize: 11 },
  switcher: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    marginHorizontal: spacing.lg,
    padding: 4,
    borderWidth: 1,
    borderColor: colors.border,
  },
  switchBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: radius.sm,
  },
  switchBtnActive: { backgroundColor: colors.accentDim },
  switchText: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 13 },
  switchTextActive: { color: '#fff' },
  content: { padding: spacing.lg, paddingBottom: 48 },
  section: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  sectionTitle: {
    color: colors.text,
    fontFamily: font.bold,
    fontSize: 15,
    marginBottom: spacing.md,
  },
  fieldLabel: {
    color: colors.textDim,
    fontFamily: font.semiBold,
    fontSize: 12,
    marginTop: spacing.sm,
    marginBottom: 6,
  },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    color: colors.text,
    fontFamily: font.regular,
    fontSize: 14,
    marginBottom: 4,
  },
  inputIconBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
  },
  inputInner: { flex: 1, color: colors.text, fontFamily: font.regular, fontSize: 14, paddingVertical: 10 },
  textarea: { minHeight: 70, textAlignVertical: 'top' },
  tall: { minHeight: 120 },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  toggleLabel: { color: colors.text, fontFamily: font.semiBold, fontSize: 14 },
  toggleSub: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  voiceCard: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.md,
  },
  voiceCardTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  voiceAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(34,211,238,0.1)',
    borderWidth: 1,
    borderColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  voiceNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  voiceName: { color: colors.text, fontFamily: font.bold, fontSize: 17, flexShrink: 1 },
  versionBadge: {
    paddingVertical: 2,
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.accentDim,
    backgroundColor: 'rgba(34,211,238,0.1)',
  },
  versionBadgeText: { color: colors.accent, fontFamily: font.semiBold, fontSize: 10 },
  changeVoiceBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.accentDim,
    borderRadius: radius.sm,
    paddingVertical: 10,
  },
  changeVoiceText: { color: colors.accent, fontFamily: font.semiBold, fontSize: 13 },
  connectBtn: {
    marginTop: spacing.md,
    borderWidth: 1,
    borderColor: colors.accentDim,
    borderRadius: radius.md,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectBtnText: { color: colors.accent, fontFamily: font.semiBold, fontSize: 14 },
  connectNote: { fontFamily: font.medium, fontSize: 12, marginTop: 8 },
  connectOk: { color: colors.green },
  connectBad: { color: colors.amber },
  presetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: spacing.sm,
    paddingVertical: 10,
    paddingHorizontal: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    backgroundColor: colors.surfaceAlt,
  },
  presetRowLabel: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 11 },
  presetRowValue: { color: colors.text, fontFamily: font.semiBold, fontSize: 14, marginTop: 1 },
  sheetBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: 8,
  },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { color: colors.text, fontFamily: font.bold, fontSize: 18 },
  sheetNote: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginBottom: 4 },
  sheetRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  sheetRowOn: { borderColor: colors.accent },
  sheetRowName: { color: colors.text, fontFamily: font.semiBold, fontSize: 14 },
  sheetRowTag: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  vmBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    padding: spacing.sm,
    marginTop: 4,
  },
  vmOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.accentDim,
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 6,
  },
  vmOptionOff: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  vmOptionText: { color: '#fff', fontFamily: font.semiBold, fontSize: 13 },
  vmOptionTextActive: { color: '#fff' },
  libraryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.accentDim,
    borderRadius: radius.sm,
    paddingVertical: 11,
    marginBottom: spacing.md,
  },
  libraryText: { color: colors.accent, fontFamily: font.semiBold, fontSize: 13 },
  carrierNote: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginBottom: 4 },
  modeGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  modeCard: {
    width: '48.5%',
    flexGrow: 1,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.md,
    gap: 4,
  },
  modeCardActive: { borderColor: colors.accent, backgroundColor: 'rgba(34,211,238,0.08)' },
  modeLabel: { color: colors.text, fontFamily: font.semiBold, fontSize: 13, marginTop: 2 },
  modeLabelActive: { color: colors.accent },
  modeSub: { color: colors.textDim, fontFamily: font.medium, fontSize: 11 },
  scheduleBox: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  scheduleTitle: { color: colors.text, fontFamily: font.bold, fontSize: 13 },
  dayRow: { flexDirection: 'row', gap: 6 },
  dayChip: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  dayChipOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  dayChipText: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 11 },
  dayChipTextOn: { color: '#fff' },
  timeRow: { flexDirection: 'row', gap: spacing.md },
  timeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 6,
  },
  timeBoxInvalid: { borderColor: colors.red },
  timeInput: {
    flex: 1,
    textAlign: 'center',
    color: colors.text,
    fontFamily: font.semiBold,
    fontSize: 14,
    paddingVertical: 10,
  },
  stepBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fieldError: { color: colors.red, fontFamily: font.medium, fontSize: 11, marginTop: 4 },
  tzWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  tzChip: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  tzChipOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  tzChipText: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 11 },
  tzChipTextOn: { color: '#fff' },
  routingSummary: {
    color: colors.textDim,
    fontFamily: font.medium,
    fontSize: 12,
    marginTop: spacing.md,
    marginBottom: 4,
  },
  routingHint: { color: colors.amber, fontFamily: font.medium, fontSize: 12, marginBottom: 6 },
  warnBox: {
    backgroundColor: 'rgba(245,158,11,0.12)',
    borderColor: 'rgba(245,158,11,0.4)',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  warnText: { color: colors.amber, fontFamily: font.semiBold, fontSize: 13 },
  errorBox: {
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderColor: 'rgba(239,68,68,0.4)',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  errorText: { color: colors.red, fontFamily: font.semiBold, fontSize: 13 },
  saveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: colors.accentDim,
    borderRadius: radius.md,
    paddingVertical: 16,
  },
  saveButtonSaved: { backgroundColor: colors.greenDark },
  saveText: { color: '#fff', fontFamily: font.bold, fontSize: 16 },
  pressed: { opacity: 0.85 },
});
