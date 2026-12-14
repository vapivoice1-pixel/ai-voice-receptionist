import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import * as Clipboard from 'expo-clipboard';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  Copy,
  FileText,
  Globe,
  Link2,
  Mic,
  Phone,
  PhoneOutgoing,
  Search,
  Sparkles,
  Upload,
  Volume2,
  Zap,
} from 'lucide-react-native';
import { colors, font, radius, spacing } from '@/lib/theme';
import { useAgentSettings, defaultWrapperConfig } from '@/lib/useAgentSettings';
import { searchTemplates, type IndustryTemplate } from '@/lib/industryTemplates';
import { PRESET_PACKAGES, CARRIERS, INDUSTRY_AUDIO_DEFAULTS, PRESET_VARIABLES } from '@/lib/presets';
import { synthesizePrompt, useFileUpload, useVoicePreview } from '@/lib/wizard';
import { supabase } from '@/lib/supabase';

const STEP_TITLES = ['Your Business', 'Train Your AI', 'Voice & Go Live', 'Forward & Test'];

function StepHeader({
  step,
  title,
  onSkip,
}: {
  step: number;
  title: string;
  onSkip?: () => void;
}) {
  return (
    <View style={styles.stepHeader}>
      <View style={styles.stepTitleRow}>
        <Text style={styles.stepCount}>Step {step + 1} of 4</Text>
        <Text style={styles.stepTime}>~3 min setup</Text>
        {onSkip ? (
          <Pressable onPress={onSkip} hitSlop={8}>
            <Text style={styles.stepSkip}>Skip to Full Editor</Text>
          </Pressable>
        ) : (
          <View style={{ width: 120 }} />
        )}
      </View>
      <Text style={styles.stepTitle}>{title}</Text>
      <View style={styles.progressTrack}>
        <View style={[styles.progressFill, { width: `${((step + 1) / 4) * 100}%` }]} />
      </View>
    </View>
  );
}

function IndustryPicker({
  selected,
  onSelect,
}: {
  selected: IndustryTemplate | null;
  onSelect: (t: IndustryTemplate) => void;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const categories = useMemo(
    () => Array.from(new Set(searchTemplates('', null).map((t) => t.category))),
    []
  );
  const results = useMemo(() => searchTemplates(query, category).slice(0, 40), [query, category]);

  return (
    <View>
      <View style={styles.searchBox}>
        <Search color={colors.textDim} size={16} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Search 50+ industries…"
          placeholderTextColor={colors.textDim}
        />
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginTop: spacing.sm }}
        contentContainerStyle={{ gap: 8 }}
      >
        {categories.map((c) => (
          <Pressable
            key={c}
            onPress={() => setCategory(category === c ? null : c)}
            style={[styles.chip, category === c && styles.chipActive]}
          >
            <Text style={[styles.chipText, category === c && styles.chipTextActive]}>{c}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <View style={{ marginTop: spacing.sm }}>
        {results.map((tpl) => (
          <Pressable
            key={tpl.id}
            onPress={() => onSelect(tpl)}
            style={[styles.templateRow, selected?.id === tpl.id && styles.templateRowActive]}
          >
            <View style={styles.flex}>
              <Text style={styles.templateName}>{tpl.name}</Text>
              <Text style={styles.templateCat}>{tpl.category}</Text>
            </View>
            {selected?.id === tpl.id ? <Check color={colors.accent} size={16} /> : null}
          </Pressable>
        ))}
        {results.length === 0 ? (
          <Text style={styles.noResults}>No industries match that search.</Text>
        ) : null}
      </View>
    </View>
  );
}

function PresetCards({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (id: string) => void;
}) {
  const { playing, playPreview } = useVoicePreview();
  return (
    <View style={{ gap: 10 }}>
      {PRESET_PACKAGES.map((p) => (
        <Pressable
          key={p.id}
          onPress={() => onSelect(p.id)}
          style={[styles.presetCard, selected === p.id && styles.templateRowActive]}
        >
          <View style={styles.presetIcon}>
            {p.id === 'ultra_fast' ? (
              <Zap color={colors.amber} size={18} />
            ) : p.id === 'executive' ? (
              <Sparkles color={colors.blue} size={18} />
            ) : p.id === 'high_volume' ? (
              <PhoneOutgoing color={colors.green} size={18} />
            ) : (
              <Volume2 color={colors.accent} size={18} />
            )}
          </View>
          <View style={styles.flex}>
            <Text style={styles.presetName}>{p.name}</Text>
            <Text style={styles.presetTagline}>{p.tagline}</Text>
            <Text style={styles.presetSpecs}>
              {p.voiceProvider} · {p.llmModel}
            </Text>
          </View>
          <Pressable
            onPress={() => playPreview(p.id)}
            style={({ pressed }) => [styles.previewButton, pressed && styles.pressed]}
          >
            {playing === p.id ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <Volume2 color={colors.accent} size={16} />
            )}
          </Pressable>
        </Pressable>
      ))}
    </View>
  );
}

export default function OnboardingScreen() {
  const router = useRouter();
  const { settings, saveSettings, saveWrapperConfig } = useAgentSettings();
  const [step, setStep] = useState(0);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Step 1
  const [businessName, setBusinessName] = useState(settings?.business_name ?? '');
  const [ownerPhone, setOwnerPhone] = useState(settings?.owner_phone ?? '');
  const [template, setTemplate] = useState<IndustryTemplate | null>(null);

  // Step 2
  const { files, pickFile, removeFile } = useFileUpload();
  const [website, setWebsite] = useState('');
  const [voiceInstructions, setVoiceInstructions] = useState('');
  const [notes, setNotes] = useState('');

  // Step 3
  const [presetId, setPresetId] = useState('balanced_pro');
  const [firstMessage, setFirstMessage] = useState('');
  const [generated, setGenerated] = useState<{ greeting: string; systemPrompt: string } | null>(
    null
  );

  const goLive = async () => {
    setLaunching(true);
    setLaunchError(null);
    const preset = PRESET_PACKAGES.find((p) => p.id === presetId) ?? PRESET_PACKAGES[0];
    const { greeting, systemPrompt } = synthesizePrompt({
      template,
      businessName,
      wrapperType: 'inbound',
      website,
      notes,
      voiceInstructions,
      files,
    });
    const greetingLine = firstMessage.trim() || greeting;

    const inbound = {
      ...defaultWrapperConfig('inbound', presetId),
      greeting: greetingLine,
      systemPrompt,
      preset_package: preset.id,
      voice_provider: preset.voiceProvider,
      voice_id: preset.voiceId,
      transcriber_provider: preset.transcriberProvider,
      transcriber_model: preset.transcriberModel,
      llm_provider: preset.llmProvider,
      llm_model: preset.llmModel,
      variables: PRESET_VARIABLES,
    };

    const { error: saveErr } = await saveSettings({
      business_name: businessName.trim(),
      owner_phone: ownerPhone.trim(),
      agent_name: template?.name ? `${template.name} Receptionist` : 'AI Receptionist',
      first_message: greetingLine,
      preset_package: preset.id,
      voice_provider: preset.voiceProvider,
      voice_id: preset.voiceId,
      transcriber_provider: preset.transcriberProvider,
      transcriber_model: preset.transcriberModel,
      llm_provider: preset.llmProvider,
      llm_model: preset.llmModel,
      knowledge_website: website.trim(),
      knowledge_notes: notes.trim(),
      voice_instructions: voiceInstructions.trim(),
      knowledge_files: files,
      onboarding_completed: true,
      agent_type: 'inbound',
      inbound_config: inbound,
      outbound_config: {
        ...defaultWrapperConfig('outbound', presetId),
        systemPrompt: template?.outboundPrompt ?? '',
        variables: PRESET_VARIABLES,
      },
      greeting: greetingLine,
    });
    if (saveErr) {
      setLaunching(false);
      setLaunchError(saveErr);
      return;
    }

    // Push live to Vapi (non-blocking; failure shown but not fatal)
    const { data: assistant, error: vapiErr } = await supabase
      .from('agent_settings')
      .select('id')
      .eq('onboarding_completed', true)
      .limit(1)
      .maybeSingle();
    void assistant;
    if (vapiErr) console.warn('settings refetch failed:', vapiErr.message);

    try {
      const { data: syncData, error: syncError } = await supabase.functions.invoke(
        'sync-vapi-assistant',
        {
          body: {
            mode: 'both',
            business_name: businessName.trim(),
            greeting: greetingLine,
            system_prompt: systemPrompt,
            preset_package: preset.id,
          },
        }
      );

      const payloadError =
        syncData && typeof syncData === 'object' && 'error' in syncData
          ? String((syncData as { error?: unknown }).error ?? '')
          : '';

      if (syncError || payloadError) {
        const rawMsg = payloadError || syncError?.message || 'Sync failed';
        const isHtmlOrLong = rawMsg.includes('<') || rawMsg.length > 140;
        const friendlyMsg = isHtmlOrLong
          ? "Saved locally, but couldn't reach the sync server. Try again from Agent Setup."
          : `Saved locally, but Vapi sync had an issue: ${rawMsg}`;
        console.warn('Vapi sync failed:', rawMsg);
        setLaunchError(friendlyMsg);
      }
    } catch (err) {
      console.warn('Vapi sync unreachable:', err instanceof Error ? err.message : err);
      setLaunchError("Saved locally, but can't reach the server, try again.");
    }

    setLaunching(false);
    setStep(3);
  };

  const onSkip = async () => {
    await saveSettings({ onboarding_completed: true });
    router.replace('/(tabs)/settings');
  };

  const copyNumber = async () => {
    const num = settings?.telnyx_number || '(Connect your Telnyx number in Agent Setup)';
    await Clipboard.setStringAsync(num);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <StepHeader step={step} title={STEP_TITLES[step]} onSkip={step < 3 ? onSkip : undefined} />

        {/* STEP 1 */}
        {step === 0 ? (
          <View>
            <View style={styles.field}>
              <Text style={styles.label}>Business Name</Text>
              <View style={styles.inputIconBox}>
                <Building2 color={colors.textDim} size={16} />
                <TextInput
                  style={styles.inputInner}
                  value={businessName}
                  onChangeText={setBusinessName}
                  placeholder="Acme Plumbing Co."
                  placeholderTextColor={colors.textDim}
                />
              </View>
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Owner Cell Number (Break-In & Alerts)</Text>
              <View style={styles.inputIconBox}>
                <Phone color={colors.red} size={16} />
                <TextInput
                  style={styles.inputInner}
                  value={ownerPhone}
                  onChangeText={setOwnerPhone}
                  placeholder="+1 555 987 6543"
                  placeholderTextColor={colors.textDim}
                  keyboardType="phone-pad"
                />
              </View>
            </View>
            <Text style={styles.label}>Your Industry</Text>
            <IndustryPicker selected={template} onSelect={setTemplate} />
          </View>
        ) : null}

        {/* STEP 2 */}
        {step === 1 ? (
          <View>
            <Text style={styles.stepIntro}>
              Combine any sources below — the more you give, the smarter your receptionist.
            </Text>
            <View style={styles.field}>
              <Text style={styles.label}>Website URL Scan</Text>
              <View style={styles.inputIconBox}>
                <Globe color={colors.accent} size={16} />
                <TextInput
                  style={styles.inputInner}
                  value={website}
                  onChangeText={setWebsite}
                  placeholder="https://yourbusiness.com"
                  placeholderTextColor={colors.textDim}
                  autoCapitalize="none"
                />
              </View>
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Quick Voice Instructions</Text>
              <View style={[styles.inputIconBox, styles.textareaBox]}>
                <Mic color={colors.green} size={16} />
                <TextInput
                  style={styles.inputInner}
                  value={voiceInstructions}
                  onChangeText={setVoiceInstructions}
                  placeholder="Dictate or type: 'We do emergency calls after hours, pricing starts at $89…'"
                  placeholderTextColor={colors.textDim}
                  multiline
                />
              </View>
              <Text style={styles.hint}>Use your keyboard's dictation mic for voice input.</Text>
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Paste FAQs / Hours</Text>
              <TextInput
                style={[styles.input, styles.textarea]}
                value={notes}
                onChangeText={setNotes}
                placeholder={'Mon–Fri 9–5\nBrake inspection $49\nWe do not service EVs'}
                placeholderTextColor={colors.textDim}
                multiline
              />
            </View>
            <View style={styles.field}>
              <Text style={styles.label}>Upload File (PDF, TXT, DOCX, CSV)</Text>
              <Pressable onPress={pickFile} style={({ pressed }) => [styles.uploadBox, pressed && styles.pressed]}>
                <Upload color={colors.accent} size={18} />
                <Text style={styles.uploadText}>Choose a document</Text>
              </Pressable>
              {files.map((f) => (
                <View key={f.name} style={styles.fileRow}>
                  <FileText color={colors.textDim} size={14} />
                  <Text style={styles.fileName}>{f.name}</Text>
                  <Text style={styles.fileSummary}>{f.summary}</Text>
                  <Pressable onPress={() => removeFile(f.name)} hitSlop={8}>
                    <Text style={styles.fileRemove}>Remove</Text>
                  </Pressable>
                </View>
              ))}
            </View>
            <Pressable
              onPress={() => {
                const result = synthesizePrompt({
                  template,
                  businessName,
                  wrapperType: 'inbound',
                  website,
                  notes,
                  voiceInstructions,
                  files,
                });
                setGenerated(result);
              }}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            >
              <Sparkles color="#fff" size={18} />
              <Text style={styles.primaryButtonText}>Generate My Receptionist</Text>
            </Pressable>
            {generated ? (
              <View style={styles.generatedBox}>
                <Text style={styles.generatedLabel}>Preview — greeting:</Text>
                <Text style={styles.generatedText}>{generated.greeting}</Text>
                <Text style={styles.generatedLabel}>System prompt ready ({generated.systemPrompt.length} chars)</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {/* STEP 3 */}
        {step === 2 ? (
          <View>
            <Text style={styles.stepIntro}>Pick a voice — tap the speaker to preview.</Text>
            <PresetCards selected={presetId} onSelect={setPresetId} />
            <View style={styles.field}>
              <Text style={styles.label}>First Line Greeting</Text>
              <TextInput
                style={[styles.input, styles.textarea]}
                value={firstMessage}
                onChangeText={setFirstMessage}
                placeholder={
                  generated?.greeting ?? 'Thanks for calling! How can I help you today?'
                }
                placeholderTextColor={colors.textDim}
                multiline
              />
              {generated && !firstMessage ? (
                <Text style={styles.hint}>Leave empty to use the generated greeting.</Text>
              ) : null}
            </View>
            {launchError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{launchError}</Text>
              </View>
            ) : null}
            <Pressable
              onPress={goLive}
              disabled={launching}
              style={({ pressed }) => [
                styles.primaryButton,
                styles.launchButton,
                launching && styles.buttonDisabled,
                pressed && styles.pressed,
              ]}
            >
              {launching ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <>
                  <Zap color="#fff" size={18} />
                  <Text style={styles.primaryButtonText}>Save & Launch Live Agent</Text>
                </>
              )}
            </Pressable>
          </View>
        ) : null}

        {/* STEP 4 */}
        {step === 3 ? (
          <View>
            <Text style={styles.stepIntro}>
              Forward your existing business number to your new AI receptionist.
            </Text>
            <View style={styles.forwardCard}>
              <Text style={styles.forwardLabel}>Your Telnyx Business Number</Text>
              <Text style={styles.forwardNumber}>
                {settings?.telnyx_number?.trim() || 'Connect in Agent Setup'}
              </Text>
              <Pressable
                onPress={copyNumber}
                style={({ pressed }) => [styles.copyButton, pressed && styles.pressed]}
              >
                <Copy color={colors.accent} size={15} />
                <Text style={styles.copyText}>Copy</Text>
              </Pressable>
            </View>
            <Text style={styles.label}>Forward your current number (one tap)</Text>
            {CARRIERS.map((c) => (
              <Pressable
                key={c.id}
                onPress={() => {
                  void import('react-native').then(({ Linking }) =>
                    Linking.openURL(
                      c.id === 'tmobile'
                        ? `tel:**21*${(settings?.telnyx_number ?? '').replace(/[^+\d]/g, '')}#`
                        : `tel:${c.code}${(settings?.telnyx_number ?? '').replace(/[^+\d]/g, '')}`
                    )
                  );
                }}
                style={({ pressed }) => [styles.carrierRow, pressed && styles.pressed]}
              >
                <Link2 color={colors.accent} size={16} />
                <View style={styles.flex}>
                  <Text style={styles.carrierName}>Forward via {c.name}</Text>
                  <Text style={styles.carrierNote}>{c.note}</Text>
                </View>
                <ArrowRight color={colors.textDim} size={14} />
              </Pressable>
            ))}
            <Pressable
              onPress={() => router.replace('/(tabs)')}
              style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}
            >
              <Phone color="#fff" size={18} />
              <Text style={styles.primaryButtonText}>Test My Agent Now</Text>
            </Pressable>
          </View>
        ) : null}

        {/* NAV */}
        <View style={styles.navRow}>
          {step > 0 ? (
            <Pressable
              onPress={() => setStep((s) => s - 1)}
              style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
            >
              <ArrowLeft color={colors.text} size={18} />
              <Text style={styles.backText}>Back</Text>
            </Pressable>
          ) : (
            <View style={{ width: 80 }} />
          )}
          {step < 2 ? (
            <Pressable
              onPress={() => setStep((s) => s + 1)}
              style={({ pressed }) => [styles.nextButton, pressed && styles.pressed]}
            >
              <Text style={styles.nextText}>Next</Text>
              <ArrowRight color="#fff" size={16} />
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  content: { padding: spacing.lg, paddingBottom: 40 },
  flex: { flex: 1 },
  stepHeader: { marginBottom: spacing.lg },
  stepTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepCount: { color: colors.accent, fontFamily: font.semiBold, fontSize: 12 },
  stepTime: { color: colors.textDim, fontFamily: font.medium, fontSize: 12 },
  stepSkip: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 12 },
  stepTitle: { color: colors.text, fontFamily: font.bold, fontSize: 24, marginTop: 6, marginBottom: 10 },
  progressTrack: { height: 4, backgroundColor: colors.surfaceAlt, borderRadius: 2, overflow: 'hidden' },
  progressFill: { height: 4, backgroundColor: colors.accent, borderRadius: 2 },
  stepIntro: {
    color: colors.textDim,
    fontFamily: font.regular,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: spacing.md,
  },
  field: { marginBottom: spacing.lg },
  label: { color: colors.text, fontFamily: font.semiBold, fontSize: 14, marginBottom: 8 },
  hint: { color: colors.textDim, fontFamily: font.regular, fontSize: 12, marginTop: 6 },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 12,
    color: colors.text,
    fontFamily: font.regular,
    fontSize: 15,
  },
  inputIconBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
  },
  textareaBox: { alignItems: 'flex-start', paddingVertical: 12 },
  inputInner: {
    flex: 1,
    color: colors.text,
    fontFamily: font.regular,
    fontSize: 15,
    paddingVertical: 12,
  },
  textarea: { minHeight: 90, textAlignVertical: 'top' },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
  },
  searchInput: { flex: 1, color: colors.text, fontFamily: font.regular, fontSize: 14 },
  chip: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipActive: { borderColor: colors.accent, backgroundColor: colors.accentDim },
  chipText: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 12 },
  chipTextActive: { color: '#fff' },
  templateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: 6,
  },
  templateRowActive: { borderColor: colors.accent, backgroundColor: colors.accentDim },
  templateName: { color: colors.text, fontFamily: font.semiBold, fontSize: 14 },
  templateCat: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  noResults: { color: colors.textDim, fontFamily: font.regular, fontSize: 13, paddingVertical: 12 },
  uploadBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1.5,
    borderColor: colors.accentDim,
    borderStyle: 'dashed',
    borderRadius: radius.md,
    paddingVertical: 16,
  },
  uploadText: { color: colors.accent, fontFamily: font.semiBold, fontSize: 14 },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    backgroundColor: colors.surface,
    borderRadius: radius.sm,
    padding: 10,
  },
  fileName: { color: colors.text, fontFamily: font.semiBold, fontSize: 13, flexShrink: 1 },
  fileSummary: { color: colors.textDim, fontFamily: font.medium, fontSize: 11, flex: 1 },
  fileRemove: { color: colors.red, fontFamily: font.semiBold, fontSize: 12 },
  primaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.accentDim,
    borderRadius: radius.md,
    paddingVertical: 15,
    marginTop: spacing.sm,
  },
  launchButton: { backgroundColor: colors.green, marginTop: spacing.md },
  buttonDisabled: { opacity: 0.7 },
  primaryButtonText: { color: '#fff', fontFamily: font.bold, fontSize: 15 },
  generatedBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  generatedLabel: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 12, marginBottom: 4 },
  generatedText: { color: colors.text, fontFamily: font.regular, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  presetCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  presetIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  presetName: { color: colors.text, fontFamily: font.semiBold, fontSize: 14 },
  presetTagline: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginTop: 1 },
  presetSpecs: { color: colors.accent, fontFamily: font.semiBold, fontSize: 11, marginTop: 3 },
  previewButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: spacing.sm,
  },
  forwardCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.lg,
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  forwardLabel: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginBottom: 4 },
  forwardNumber: { color: colors.text, fontFamily: font.bold, fontSize: 22, marginBottom: 10 },
  copyButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.accentDim,
    borderRadius: radius.pill,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  copyText: { color: colors.accent, fontFamily: font.semiBold, fontSize: 13 },
  carrierRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: 6,
  },
  carrierName: { color: colors.text, fontFamily: font.semiBold, fontSize: 14 },
  carrierNote: { color: colors.textDim, fontFamily: font.medium, fontSize: 11, marginTop: 2 },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  backText: { color: colors.text, fontFamily: font.semiBold, fontSize: 15 },
  nextButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.accentDim,
    borderRadius: radius.md,
    paddingVertical: 12,
    paddingHorizontal: 24,
  },
  nextText: { color: '#fff', fontFamily: font.bold, fontSize: 15 },
  errorBox: {
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderColor: 'rgba(239,68,68,0.4)',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  errorText: { color: colors.red, fontFamily: font.semiBold, fontSize: 13 },
  pressed: { opacity: 0.85 },
});
