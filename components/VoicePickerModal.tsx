import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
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
import * as Speech from 'expo-speech';
import { Sound } from 'expo-av/build/Audio';
import * as AudioNS from 'expo-av/build/Audio';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Minus,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Square,
  Star,
  X,
  Zap,
} from 'lucide-react-native';
import { colors, font, radius, spacing } from '@/lib/theme';
import type { WrapperConfig } from '@/lib/types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
export type VoiceProvider = 'vapi' | '11labs';
export type VoiceLanguage = 'en' | 'es' | 'multi';
export type BackgroundSound = 'off' | 'office' | 'default' | 'custom';

export interface CatalogVoice {
  /** Stable key, `${provider}:${voiceId}`. */
  key: string;
  name: string;
  provider: VoiceProvider;
  /** The id sent to Vapi. */
  voiceId: string;
  /** Other ids that should resolve to this voice (older saved configs). */
  aliases?: string[];
  gender: 'female' | 'male';
  tags: string[];
  /** Typical first-audio latency in milliseconds (curated estimate). */
  latencyMs: number;
  /** Naturalness rating out of 5 (curated estimate). */
  humanness: number;
  /** Optional hosted preview clip. Absent = on-device sample is used. */
  previewUrl?: string;
}

export interface VoiceSelection {
  provider: VoiceProvider | string;
  voiceId: string;
  speed: number;
  language: VoiceLanguage;
  backgroundSound: BackgroundSound;
  /** https URL, used when backgroundSound is 'custom'. */
  backgroundSoundUrl: string;
}

export const DEFAULT_VOICE_SPEED = 1.0;
export const MIN_VOICE_SPEED = 0.8;
export const MAX_VOICE_SPEED = 1.2;
const SPEED_STEP = 0.05;

export const PROVIDER_LABEL: Record<VoiceProvider, string> = {
  vapi: 'Vapi v2',
  '11labs': 'ElevenLabs',
};

function v(
  provider: VoiceProvider,
  name: string,
  voiceId: string,
  gender: 'female' | 'male',
  tags: string[],
  latencyMs: number,
  humanness: number,
  aliases?: string[]
): CatalogVoice {
  return { key: `${provider}:${voiceId}`, name, provider, voiceId, gender, tags, latencyMs, humanness, aliases };
}

/**
 * Curated catalog. Latency / humanness are editorial estimates for ordering and
 * comparison, not live measurements. Clara is the default and always first.
 * Optional hosted preview clips can be served from
 * EXPO_PUBLIC_VOICE_PREVIEW_BASE_URL as `<base>/<provider>/<voiceId>.mp3`.
 */
export const VOICE_CATALOG: CatalogVoice[] = [
  v('vapi', 'Clara', 'Clara', 'female', ['Warm', 'Empathetic', 'Natural'], 180, 4.9),
  v('vapi', 'Godfrey', 'Godfrey', 'male', ['Calm', 'Authoritative', 'Mature'], 190, 4.7),
  v('vapi', 'Sagar', 'Sagar', 'male', ['Calm', 'Clear', 'Professional'], 195, 4.6),
  v('vapi', 'Neil', 'Neil', 'male', ['Crisp', 'Confident'], 185, 4.6),
  v('vapi', 'Layla', 'Layla', 'female', ['Friendly', 'Upbeat', 'Empathetic'], 190, 4.7),
  v('vapi', 'Nico', 'Nico', 'male', ['Warm', 'Friendly', 'Youthful'], 195, 4.6),
  v('vapi', 'Kai', 'Kai', 'male', ['Crisp', 'Energetic', 'Youthful'], 185, 4.5),
  v('vapi', 'Elliot', 'Elliot', 'male', ['Calm', 'Professional'], 190, 4.7),
  v('11labs', 'Sarah', 'EXAVITQu4vr4xnSDxMaL', 'female', ['Warm', 'Empathetic'], 320, 4.8, ['sarah']),
  v('11labs', 'Rachel', '21m00Tcm4TlvDq8ikWAM', 'female', ['Calm', 'Professional'], 340, 4.8, ['rachel']),
  v('11labs', 'Matilda', 'XrExE9yKIg1WjnnlVkGX', 'female', ['Warm', 'Friendly'], 330, 4.7, ['matilda']),
  v('11labs', 'Domi', 'AZnzlk1XvdvUeBnXmlld', 'female', ['Crisp', 'Confident'], 325, 4.6),
  v('11labs', 'Adam', 'pNInz6obpgDQGcFmaJgB', 'male', ['Crisp', 'Authoritative'], 335, 4.7),
  v('11labs', 'Josh', 'TxGEqnHWrfWFTfGW9XjX', 'male', ['Warm', 'Conversational'], 330, 4.7),
  v('11labs', 'Antoni', 'ErXwobaYiN019PkySvjV', 'male', ['Calm', 'Empathetic'], 340, 4.6),
];

export const DEFAULT_VOICE: CatalogVoice = VOICE_CATALOG[0];

export function normalizeProvider(raw: string | null | undefined): string {
  const p = (raw ?? '').trim().toLowerCase();
  if (!p) return '';
  if (p === 'elevenlabs' || p === 'eleven_labs' || p === 'eleven-labs' || p === 'eleven labs') return '11labs';
  return p;
}

/**
 * Finds the catalog entry for a stored provider + voice id. An unset voice id
 * resolves to Clara. Returns null for a custom/cloned id that is not in the catalog.
 */
export function findVoice(
  provider: string | null | undefined,
  voiceId: string | null | undefined
): CatalogVoice | null {
  const id = (voiceId ?? '').trim();
  if (!id) return DEFAULT_VOICE;
  const p = normalizeProvider(provider);
  const lower = id.toLowerCase();
  const matches = (c: CatalogVoice) =>
    c.voiceId.toLowerCase() === lower || (c.aliases ?? []).some((a) => a.toLowerCase() === lower);
  return VOICE_CATALOG.find((c) => (!p || c.provider === p) && matches(c)) ?? null;
}

export function voiceFromConfig(cfg: Partial<WrapperConfig>): VoiceSelection {
  const found = findVoice(cfg.voice_provider, cfg.voice_id);
  const speedRaw = typeof cfg.voice_speed === 'number' ? cfg.voice_speed : DEFAULT_VOICE_SPEED;
  return {
    provider: found ? found.provider : normalizeProvider(cfg.voice_provider) || '11labs',
    voiceId: found ? found.voiceId : (cfg.voice_id ?? '').trim(),
    speed: clampSpeed(speedRaw),
    language: cfg.voice_language === 'es' || cfg.voice_language === 'multi' ? cfg.voice_language : 'en',
    backgroundSound:
      cfg.background_sound === 'off' ||
      cfg.background_sound === 'office' ||
      cfg.background_sound === 'custom'
        ? cfg.background_sound
        : 'default',
    backgroundSoundUrl: (cfg.background_sound_url ?? '').trim(),
  };
}

export function voiceSelectionToConfig(sel: VoiceSelection): Partial<WrapperConfig> {
  return {
    voice_provider: sel.provider,
    voice_id: sel.voiceId,
    voice_speed: clampSpeed(sel.speed),
    voice_language: sel.language,
    background_sound: sel.backgroundSound,
    background_sound_url: sel.backgroundSoundUrl.trim(),
  };
}

function clampSpeed(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_VOICE_SPEED;
  const clamped = Math.min(MAX_VOICE_SPEED, Math.max(MIN_VOICE_SPEED, n));
  return Math.round(clamped * 100) / 100;
}

function formatSpeed(n: number): string {
  return `${n.toFixed(2).replace(/0$/, '')}x`;
}

// ---------------------------------------------------------------------------
// Filters / options
// ---------------------------------------------------------------------------
type FilterId = 'all' | 'vapi' | '11labs' | 'female' | 'male' | 'warm' | 'calm' | 'crisp' | 'empathetic';

const FILTERS: Array<{ id: FilterId; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'vapi', label: 'Vapi v2' },
  { id: '11labs', label: 'ElevenLabs' },
  { id: 'female', label: 'Female' },
  { id: 'male', label: 'Male' },
  { id: 'warm', label: 'Warm' },
  { id: 'calm', label: 'Calm' },
  { id: 'crisp', label: 'Crisp' },
  { id: 'empathetic', label: 'Empathetic' },
];

const LANGUAGES: Array<{ id: VoiceLanguage; label: string }> = [
  { id: 'en', label: 'English' },
  { id: 'es', label: 'Spanish' },
  { id: 'multi', label: 'Bilingual EN/ES' },
];

const BACKGROUNDS: Array<{ id: BackgroundSound; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'office', label: 'Office' },
  { id: 'default', label: 'Default' },
  { id: 'custom', label: 'Custom' },
];

function matchesFilter(c: CatalogVoice, f: FilterId): boolean {
  switch (f) {
    case 'all':
      return true;
    case 'vapi':
    case '11labs':
      return c.provider === f;
    case 'female':
    case 'male':
      return c.gender === f;
    default:
      return c.tags.some((t) => t.toLowerCase() === f);
  }
}

function matchesQuery(c: CatalogVoice, q: string): boolean {
  if (!q) return true;
  const hay = [c.name, PROVIDER_LABEL[c.provider], c.gender, ...c.tags].join(' ').toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((part) => hay.includes(part));
}

// ---------------------------------------------------------------------------
// Preview playback. Never throws: a missing/offline clip falls back to an
// on-device sample, and any failure just resets the button.
// ---------------------------------------------------------------------------
const PREVIEW_BASE_URL = process.env.EXPO_PUBLIC_VOICE_PREVIEW_BASE_URL;
const LOAD_TIMEOUT_MS = 8000;

function previewUrlFor(c: CatalogVoice): string | null {
  if (c.previewUrl) return c.previewUrl;
  if (!PREVIEW_BASE_URL) return null;
  return `${PREVIEW_BASE_URL.replace(/\/+$/, '')}/${c.provider}/${encodeURIComponent(c.voiceId)}.mp3`;
}

function sampleText(language: VoiceLanguage): string {
  return language === 'es'
    ? 'Hola, gracias por llamar. ¿En qué puedo ayudarle hoy?'
    : 'Hi, thanks for calling! How can I help you today?';
}

function loadSound(url: string, onStatus: (s: { isLoaded: boolean; didJustFinish?: boolean }) => void): Promise<Sound> {
  return new Promise<Sound>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(new Error('preview timed out'));
    }, LOAD_TIMEOUT_MS);
    Sound.createAsync({ uri: url }, { shouldPlay: true }, (status) =>
      onStatus({
        isLoaded: status.isLoaded,
        didJustFinish: status.isLoaded ? status.didJustFinish : undefined,
      })
    )
      .then(({ sound }) => {
        if (settled) {
          // Arrived after the timeout: don't leak it.
          void sound.unloadAsync().catch(() => undefined);
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(sound);
      })
      .catch((e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(e);
      });
  });
}

function useVoiceSample() {
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [loadingKey, setLoadingKey] = useState<string | null>(null);
  const soundRef = useRef<Sound | null>(null);
  const tokenRef = useRef(0);
  const activeRef = useRef<string | null>(null);

  const stop = useCallback(async () => {
    tokenRef.current += 1;
    activeRef.current = null;
    try {
      Speech.stop();
    } catch {
      // ignore
    }
    const s = soundRef.current;
    soundRef.current = null;
    if (s) {
      try {
        await s.stopAsync();
      } catch {
        // already stopped or unloaded
      }
      try {
        await s.unloadAsync();
      } catch {
        // ignore
      }
    }
    setPlayingKey(null);
    setLoadingKey(null);
  }, []);

  const toggle = useCallback(
    async (voice: CatalogVoice, language: VoiceLanguage) => {
      if (activeRef.current === voice.key) {
        await stop();
        return;
      }
      await stop();
      const token = tokenRef.current + 1;
      tokenRef.current = token;
      activeRef.current = voice.key;
      const alive = () => tokenRef.current === token;
      setLoadingKey(voice.key);

      const url = previewUrlFor(voice);
      if (url) {
        try {
          await AudioNS.setAudioModeAsync({ playsInSilentModeIOS: true }).catch(() => undefined);
          const sound = await loadSound(url, (status) => {
            if (status.isLoaded && status.didJustFinish && alive()) void stop();
          });
          if (!alive()) {
            void sound.unloadAsync().catch(() => undefined);
            return;
          }
          soundRef.current = sound;
          setLoadingKey(null);
          setPlayingKey(voice.key);
          return;
        } catch {
          // Offline, bad URL, timeout: fall through to the on-device sample.
        }
      }

      if (!alive()) return;
      try {
        const done = () => {
          if (!alive()) return;
          activeRef.current = null;
          setPlayingKey(null);
          setLoadingKey(null);
        };
        Speech.speak(sampleText(language), {
          language: language === 'es' ? 'es-ES' : 'en-US',
          onDone: done,
          onStopped: done,
          onError: done,
        });
        setLoadingKey(null);
        setPlayingKey(voice.key);
      } catch {
        activeRef.current = null;
        setPlayingKey(null);
        setLoadingKey(null);
      }
    },
    [stop]
  );

  useEffect(() => {
    return () => {
      void stop();
    };
  }, [stop]);

  return { playingKey, loadingKey, toggle, stop };
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------
export function ProviderBadge({ provider }: { provider: VoiceProvider }) {
  return (
    <View style={[styles.badge, provider === 'vapi' ? styles.badgeVapi : styles.badgeEleven]}>
      <Text style={[styles.badgeText, provider === 'vapi' ? styles.badgeTextVapi : styles.badgeTextEleven]}>
        {PROVIDER_LABEL[provider]}
      </Text>
    </View>
  );
}

function VoiceRow({
  voice,
  selected,
  playing,
  loading,
  onSelect,
  onToggle,
}: {
  voice: CatalogVoice;
  selected: boolean;
  playing: boolean;
  loading: boolean;
  onSelect: () => void;
  onToggle: () => void;
}) {
  return (
    <Pressable
      onPress={onSelect}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.row, selected && styles.rowSelected, pressed && styles.pressed]}
    >
      <View style={styles.flex}>
        <View style={styles.rowTop}>
          <Text style={styles.rowName} numberOfLines={1}>
            {voice.name}
          </Text>
          <ProviderBadge provider={voice.provider} />
          {selected ? <Check color={colors.accent} size={14} /> : null}
        </View>
        <View style={styles.tagRow}>
          {voice.tags.map((t) => (
            <View key={t} style={styles.tag}>
              <Text style={styles.tagText}>{t}</Text>
            </View>
          ))}
        </View>
        <View style={styles.metricRow}>
          <View style={styles.metric}>
            <Zap color={colors.amber} size={12} />
            <Text style={styles.metricText}>{voice.latencyMs} ms latency</Text>
          </View>
          <View style={styles.metric}>
            <Star color={colors.accent} size={12} />
            <Text style={styles.metricText}>{voice.humanness.toFixed(1)} humanness</Text>
          </View>
        </View>
      </View>
      <Pressable
        onPress={onToggle}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={playing ? `Stop ${voice.name} preview` : `Play ${voice.name} preview`}
        style={({ pressed }) => [styles.playBtn, playing && styles.playBtnOn, pressed && styles.pressed]}
      >
        {loading ? (
          <ActivityIndicator size="small" color={colors.accent} />
        ) : playing ? (
          <Square color="#fff" size={13} fill="#fff" />
        ) : (
          <Play color={colors.accent} size={14} fill={colors.accent} />
        )}
      </Pressable>
    </Pressable>
  );
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => [styles.chip, on && styles.chipOn, pressed && styles.pressed]}
    >
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

export interface VoicePickerModalProps {
  visible: boolean;
  onClose: () => void;
  /** The wrapper config currently being edited. */
  current: Partial<WrapperConfig>;
  wrapper: 'inbound' | 'outbound';
  /**
   * Persist + sync. Resolve with an error message to keep the modal open, or
   * null on success.
   */
  onApply: (selection: VoiceSelection, applyToBoth: boolean) => Promise<string | null>;
}

export function VoicePickerModal({ visible, onClose, current, wrapper, onApply }: VoicePickerModalProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterId>('all');
  const [selection, setSelection] = useState<VoiceSelection>(() => voiceFromConfig(current));
  const [tuningOpen, setTuningOpen] = useState(false);
  const [applyToBoth, setApplyToBoth] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sample = useVoiceSample();

  // Re-seed each time the modal opens; stop any preview when it closes.
  useEffect(() => {
    if (visible) {
      setSelection(voiceFromConfig(current));
      setQuery('');
      setFilter('all');
      setTuningOpen(false);
      setApplyToBoth(false);
      setError(null);
      setApplying(false);
    } else {
      void sample.stop();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const selectedKey = `${normalizeProvider(String(selection.provider))}:${selection.voiceId}`;
  const selectedVoice = findVoice(String(selection.provider), selection.voiceId);

  // A saved custom/cloned id that isn't in the catalog stays selectable.
  const customVoice: CatalogVoice | null = useMemo(() => {
    if (selectedVoice || !selection.voiceId) return null;
    const p = normalizeProvider(String(selection.provider));
    const provider: VoiceProvider = p === 'vapi' ? 'vapi' : '11labs';
    return {
      key: `${provider}:${selection.voiceId}`,
      name: 'Custom voice',
      provider,
      voiceId: selection.voiceId,
      gender: 'female',
      tags: ['Custom'],
      latencyMs: 0,
      humanness: 0,
    };
  }, [selectedVoice, selection.provider, selection.voiceId]);

  const data = useMemo(() => {
    const list = VOICE_CATALOG.filter((c) => matchesFilter(c, filter) && matchesQuery(c, query.trim()));
    return customVoice && filter === 'all' && !query.trim() ? [customVoice, ...list] : list;
  }, [filter, query, customVoice]);

  const choose = (c: CatalogVoice) =>
    setSelection((s) => ({ ...s, provider: c.provider, voiceId: c.voiceId }));

  const stepSpeed = (delta: number) =>
    setSelection((s) => ({ ...s, speed: clampSpeed(s.speed + delta) }));

  const apply = async () => {
    if (applying) return;
    if (selection.backgroundSound === 'custom' && !/^https:\/\/\S+$/i.test(selection.backgroundSoundUrl.trim())) {
      setTuningOpen(true);
      setError('Custom background sound needs an https:// link to an audio file.');
      return;
    }
    setApplying(true);
    setError(null);
    await sample.stop();
    try {
      const problem = await onApply(
        { ...selection, speed: clampSpeed(selection.speed), voiceId: selection.voiceId || DEFAULT_VOICE.voiceId },
        applyToBoth
      );
      if (problem) {
        setError(problem);
        setApplying(false);
        return;
      }
      setApplying(false);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the voice.');
      setApplying(false);
    }
  };

  const languageLabel = LANGUAGES.find((l) => l.id === selection.language)?.label ?? 'English';
  const backgroundLabel = BACKGROUNDS.find((b) => b.id === selection.backgroundSound)?.label ?? 'Default';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : undefined}
      onRequestClose={onClose}
    >
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.title}>Choose Voice</Text>
          <Pressable
            onPress={onClose}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Close voice picker"
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
          >
            <X color={colors.textDim} size={18} />
          </Pressable>
        </View>

        <View style={styles.searchBox}>
          <Search color={colors.textDim} size={16} />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Search voice..."
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
          {query ? (
            <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
              <X color={colors.textDim} size={14} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.filterWrap}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterRow}>
            {FILTERS.map((f) => (
              <Chip key={f.id} label={f.label} on={filter === f.id} onPress={() => setFilter(f.id)} />
            ))}
          </ScrollView>
        </View>

        <FlatList
          style={styles.flex}
          contentContainerStyle={styles.listContent}
          data={data}
          keyExtractor={(c) => c.key}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <VoiceRow
              voice={item}
              selected={item.key === selectedKey}
              playing={sample.playingKey === item.key}
              loading={sample.loadingKey === item.key}
              onSelect={() => choose(item)}
              onToggle={() => void sample.toggle(item, selection.language)}
            />
          )}
          ListEmptyComponent={
            <View style={styles.empty}>
              <Text style={styles.emptyText}>No voices match. Try a different search or filter.</Text>
            </View>
          }
          ListFooterComponent={
            <Text style={styles.footnote}>
              Previews play a hosted clip when one is available, otherwise a short on-device sample.
            </Text>
          }
        />

        <View style={styles.footer}>
          <Pressable
            onPress={() => setTuningOpen((o) => !o)}
            accessibilityRole="button"
            accessibilityState={{ expanded: tuningOpen }}
            style={({ pressed }) => [styles.tuneHeader, pressed && styles.pressed]}
          >
            <SlidersHorizontal color={colors.accent} size={15} />
            <View style={styles.flex}>
              <Text style={styles.tuneTitle}>Voice tuning</Text>
              <Text style={styles.tuneSummary} numberOfLines={1}>
                {languageLabel} · {formatSpeed(selection.speed)} · Background {backgroundLabel}
              </Text>
            </View>
            {tuningOpen ? (
              <ChevronDown color={colors.textDim} size={18} />
            ) : (
              <ChevronUp color={colors.textDim} size={18} />
            )}
          </Pressable>

          {tuningOpen ? (
            <View style={styles.tuneBody}>
              <Text style={styles.tuneLabel}>Primary Language</Text>
              <View style={styles.chipWrap}>
                {LANGUAGES.map((l) => (
                  <Chip
                    key={l.id}
                    label={l.label}
                    on={selection.language === l.id}
                    onPress={() => setSelection((s) => ({ ...s, language: l.id }))}
                  />
                ))}
              </View>

              <Text style={styles.tuneLabel}>Speed</Text>
              <View style={styles.speedRow}>
                <Pressable
                  onPress={() => stepSpeed(-SPEED_STEP)}
                  disabled={selection.speed <= MIN_VOICE_SPEED}
                  accessibilityLabel="Slower"
                  style={({ pressed }) => [
                    styles.stepBtn,
                    selection.speed <= MIN_VOICE_SPEED && styles.stepBtnOff,
                    pressed && styles.pressed,
                  ]}
                >
                  <Minus color={colors.accent} size={16} />
                </Pressable>
                <Pressable
                  onPress={() => setSelection((s) => ({ ...s, speed: DEFAULT_VOICE_SPEED }))}
                  accessibilityLabel="Reset speed to 1.0x"
                  style={styles.speedValueBox}
                >
                  <Text style={styles.speedValue}>{formatSpeed(selection.speed)}</Text>
                  <Text style={styles.speedHint}>
                    {formatSpeed(MIN_VOICE_SPEED)} – {formatSpeed(MAX_VOICE_SPEED)} · tap to reset
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => stepSpeed(SPEED_STEP)}
                  disabled={selection.speed >= MAX_VOICE_SPEED}
                  accessibilityLabel="Faster"
                  style={({ pressed }) => [
                    styles.stepBtn,
                    selection.speed >= MAX_VOICE_SPEED && styles.stepBtnOff,
                    pressed && styles.pressed,
                  ]}
                >
                  <Plus color={colors.accent} size={16} />
                </Pressable>
              </View>

              <Text style={styles.tuneLabel}>Background sound</Text>
              <View style={styles.chipWrap}>
                {BACKGROUNDS.map((b) => (
                  <Chip
                    key={b.id}
                    label={b.label}
                    on={selection.backgroundSound === b.id}
                    onPress={() => setSelection((s) => ({ ...s, backgroundSound: b.id }))}
                  />
                ))}
              </View>
              {selection.backgroundSound === 'custom' ? (
                <View style={styles.urlBox}>
                  <TextInput
                    style={styles.urlInput}
                    value={selection.backgroundSoundUrl}
                    onChangeText={(t) => setSelection((s) => ({ ...s, backgroundSoundUrl: t }))}
                    placeholder="https://example.com/ambience.mp3"
                    placeholderTextColor={colors.textDim}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                  />
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={styles.bothRow}>
            <View style={styles.flex}>
              <Text style={styles.bothLabel}>Use for both agents</Text>
              <Text style={styles.bothSub}>
                {applyToBoth
                  ? 'Inbound and Outbound get this voice'
                  : `Only the ${wrapper === 'inbound' ? 'Inbound' : 'Outbound'} agent changes`}
              </Text>
            </View>
            <Switch
              value={applyToBoth}
              onValueChange={setApplyToBoth}
              trackColor={{ false: colors.border, true: colors.accentDim }}
              thumbColor={applyToBoth ? colors.accent : colors.textDim}
            />
          </View>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <Pressable
            onPress={() => void apply()}
            disabled={applying}
            accessibilityRole="button"
            style={({ pressed }) => [styles.applyBtn, applying && styles.applyBtnBusy, pressed && styles.pressed]}
          >
            {applying ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.applyText}>Apply &amp; Sync Voice</Text>
            )}
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  pressed: { opacity: 0.85 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  title: { color: colors.text, fontFamily: font.bold, fontSize: 22 },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
  },
  searchInput: { flex: 1, color: colors.text, fontFamily: font.regular, fontSize: 14, paddingVertical: 10 },
  filterWrap: { marginTop: spacing.sm },
  filterRow: { paddingHorizontal: spacing.lg, gap: 6, paddingVertical: 4 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  chipText: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 12 },
  chipTextOn: { color: '#fff' },
  listContent: { padding: spacing.lg, paddingTop: spacing.sm, gap: 8 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  rowSelected: { borderColor: colors.accent, backgroundColor: 'rgba(34,211,238,0.07)' },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowName: { color: colors.text, fontFamily: font.bold, fontSize: 15, flexShrink: 1 },
  badge: { paddingVertical: 2, paddingHorizontal: 7, borderRadius: radius.pill, borderWidth: 1 },
  badgeVapi: { borderColor: colors.accentDim, backgroundColor: 'rgba(34,211,238,0.1)' },
  badgeEleven: { borderColor: colors.blueDark, backgroundColor: 'rgba(59,130,246,0.12)' },
  badgeText: { fontFamily: font.semiBold, fontSize: 10 },
  badgeTextVapi: { color: colors.accent },
  badgeTextEleven: { color: colors.blue },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 6 },
  tag: { backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, paddingVertical: 2, paddingHorizontal: 7 },
  tagText: { color: colors.textDim, fontFamily: font.medium, fontSize: 11 },
  metricRow: { flexDirection: 'row', gap: 14, marginTop: 7 },
  metric: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  metricText: { color: colors.textDim, fontFamily: font.medium, fontSize: 11 },
  playBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playBtnOn: { backgroundColor: colors.accentDim, borderColor: colors.accent },
  empty: { paddingVertical: 40, alignItems: 'center' },
  emptyText: { color: colors.textDim, fontFamily: font.medium, fontSize: 13 },
  footnote: { color: colors.textDim, fontFamily: font.medium, fontSize: 11, textAlign: 'center', marginTop: 4 },
  footer: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  tuneHeader: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 },
  tuneTitle: { color: colors.text, fontFamily: font.semiBold, fontSize: 14 },
  tuneSummary: { color: colors.textDim, fontFamily: font.medium, fontSize: 11, marginTop: 1 },
  tuneBody: { paddingBottom: spacing.sm },
  tuneLabel: {
    color: colors.textDim,
    fontFamily: font.semiBold,
    fontSize: 12,
    marginTop: spacing.sm,
    marginBottom: 6,
  },
  speedRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  stepBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnOff: { opacity: 0.35 },
  speedValueBox: {
    flex: 1,
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingVertical: 6,
  },
  speedValue: { color: colors.text, fontFamily: font.bold, fontSize: 18 },
  speedHint: { color: colors.textDim, fontFamily: font.medium, fontSize: 10, marginTop: 1 },
  urlBox: {
    marginTop: 8,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.md,
  },
  urlInput: { color: colors.text, fontFamily: font.regular, fontSize: 13, paddingVertical: 10 },
  bothRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, gap: spacing.md },
  bothLabel: { color: colors.text, fontFamily: font.semiBold, fontSize: 13 },
  bothSub: { color: colors.textDim, fontFamily: font.medium, fontSize: 11, marginTop: 1 },
  errorBox: {
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderColor: 'rgba(239,68,68,0.4)',
    borderWidth: 1,
    borderRadius: radius.sm,
    padding: spacing.sm,
    marginTop: 6,
  },
  errorText: { color: colors.red, fontFamily: font.semiBold, fontSize: 12 },
  applyBtn: {
    marginTop: spacing.sm,
    backgroundColor: colors.accentDim,
    borderRadius: radius.md,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyBtnBusy: { opacity: 0.7 },
  applyText: { color: '#fff', fontFamily: font.bold, fontSize: 15 },
});
