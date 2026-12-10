import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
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
  Check,
  Clock,
  Library,
  MessageSquare,
  Phone,
  PhoneOutgoing,
  RefreshCcw,
  RotateCcw,
  Save,
  Star,
  Timer,
  Volume2,
  X,
} from 'lucide-react-native';
import { colors, font, radius, spacing } from '@/lib/theme';
import {
  useAgentSettings,
  defaultWrapperConfig,
} from '@/lib/useAgentSettings';
import { CARRIERS, PRESET_PACKAGES, type DynamicVariable } from '@/lib/presets';
import { VOICE_PREVIEWS } from '@/lib/presets';
import { useVoicePreview } from '@/lib/wizard';
import { RetryBanner } from '@/components/RetryBanner';
import type { IndustryTemplate } from '@/lib/industryTemplates';
import type { WrapperConfig } from '@/lib/types';
import { TemplateLibraryModal } from './template-library';
import { VariablesManager, insertVariable } from './variables-manager';
import { QuickDialer } from './quick-dialer';

type WrapperType = 'inbound' | 'outbound';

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

function PresetSelector({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (id: string) => void;
}) {
  const { playing, playPreview } = useVoicePreview();
  return (
    <View style={{ gap: 8 }}>
      {PRESET_PACKAGES.map((p) => (
        <View
          key={p.id}
          style={[styles.presetCard, selected === p.id && styles.cardActive]}
        >
          <Pressable onPress={() => onSelect(p.id)} style={styles.flex}>
            <Text style={styles.presetName}>{p.name}</Text>
            <Text style={styles.presetTagline}>{p.tagline}</Text>
            <Text style={styles.presetSpecs}>
              {p.voiceProvider} voice · {p.transcriberProvider} {p.transcriberModel} · {p.llmModel}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => playPreview(p.id)}
            style={({ pressed }) => [styles.previewBtn, pressed && styles.pressed]}
          >
            {playing === p.id ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Volume2 color={colors.accent} size={15} />
            )}
          </Pressable>
        </View>
      ))}
    </View>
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
  const [voiceIdOverride, setVoiceIdOverride] = useState('');

  useEffect(() => {
    if (settings) {
      const stored =
        wrapper === 'inbound' ? settings.inbound_config : settings.outbound_config;
      setConfig({ ...defaultWrapperConfig(wrapper, settings.preset_package), ...(stored ?? {}) });
      setVoiceIdOverride('');
    }
  }, [settings, wrapper]);

  const set = useCallback(
    <K extends keyof WrapperConfig>(key: K, value: WrapperConfig[K]) =>
      setConfig((c) => ({ ...c, [key]: value })),
    []
  );

  const save = async () => {
    setSaving(true);
    setSaved(false);
    setSaveError(null);
    const { error } = await saveWrapperConfig(wrapper, config);
    setSaving(false);
    if (error) setSaveError(error);
    else {
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    }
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
    setVoiceIdOverride('');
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
            <Text style={styles.fieldLabel}>Telnyx Phone Number ID</Text>
            <TextInput
              style={styles.input}
              value={settings?.telnyx_phone_number_id ?? ''}
              onChangeText={(v) => void saveSettings({ telnyx_phone_number_id: v })}
              placeholder="Shared by inbound & outbound"
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
            />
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

          {/* Preset packages */}
          <Section title="Quick Preset Package">
            <PresetSelector selected={config.preset_package ?? 'balanced_pro'} onSelect={applyPreset} />
            <Text style={styles.fieldLabel}>Custom / Cloned Voice ID (optional)</Text>
            <TextInput
              style={styles.input}
              value={voiceIdOverride || config.voice_id || ''}
              onChangeText={(v) => {
                setVoiceIdOverride(v);
                set('voice_id', v);
              }}
              placeholder="e.g. elevenlabs custom voice id"
              placeholderTextColor={colors.textDim}
              autoCapitalize="none"
            />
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
            <Section title="Inbound Wrapper — 24/7 Answering">
              <Toggle
                label="Answer Calls 24/7"
                sub="Agent picks up every call, any hour"
                value={config.answer_247 ?? true}
                onChange={(v) => set('answer_247', v)}
              />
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
  presetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    padding: spacing.sm,
  },
  cardActive: { borderColor: colors.accent },
  presetName: { color: colors.text, fontFamily: font.semiBold, fontSize: 13 },
  presetTagline: { color: colors.textDim, fontFamily: font.medium, fontSize: 11, marginTop: 1 },
  presetSpecs: { color: colors.accent, fontFamily: font.semiBold, fontSize: 10, marginTop: 2 },
  previewBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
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
