import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getAudio, type PlaybackSound } from '@/lib/audio';
import { Linking } from 'react-native';
import {
  Calendar as CalendarIcon,
  ChevronRight,
  MessageSquare,
  Phone,
  Play,
  Square,
  X,
} from 'lucide-react-native';
import { colors, font, radius, spacing } from '@/lib/theme';
import { supabase } from '@/lib/supabase';
import { cacheRead, cacheWrite, queryWithRetry } from '@/lib/resilient';
import { RetryBanner } from '@/components/RetryBanner';
import { useAgentSettings } from '@/lib/useAgentSettings';
import {
  formatDateTime,
  formatDuration,
  type Call,
  type Intent,
  type TranscriptLine,
} from '@/lib/types';

const intentStyles: Record<Intent, { bg: string; fg: string }> = {
  Booked: { bg: 'rgba(34,197,94,0.14)', fg: colors.green },
  'New Lead': { bg: 'rgba(59,130,246,0.14)', fg: colors.blue },
  Urgent: { bg: 'rgba(245,158,11,0.14)', fg: colors.amber },
  Spam: { bg: 'rgba(239,68,68,0.14)', fg: colors.red },
};

const CALLS_CACHE_KEY = 'calls_cache';

function IntentBadge({ intent }: { intent: Intent }) {
  const s = intentStyles[intent] ?? intentStyles['New Lead'];
  return (
    <View style={[styles.intentBadge, { backgroundColor: s.bg }]}>
      <Text style={[styles.intentText, { color: s.fg }]}>{intent}</Text>
    </View>
  );
}

function CallRow({ call, onPress }: { call: Call; onPress: () => void }) {
  const bullets = (call.summary ?? '')
    .split('\n')
    .map((l) => l.replace(/^[-•*\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 3);
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <View style={styles.rowTop}>
        <View style={styles.rowWho}>
          <Text style={styles.rowName}>{call.caller_name?.trim() || 'Unknown caller'}</Text>
          <Text style={styles.rowNumber}>{call.caller_number}</Text>
        </View>
        <IntentBadge intent={call.intent} />
      </View>
      <View style={styles.rowMeta}>
        <CalendarIcon color={colors.textDim} size={12} />
        <Text style={styles.rowMetaText}>
          {formatDateTime(call.started_at ?? call.created_at)}
        </Text>
        <Text style={styles.rowMetaDot}>·</Text>
        <Text style={styles.rowMetaText}>{formatDuration(call.duration_seconds)}</Text>
        {call.missed ? <Text style={styles.missedTag}>Missed</Text> : null}
      </View>
      {bullets.length > 0 ? (
        <View style={styles.summaryCard}>
          {bullets.map((b, i) => (
            <View key={i} style={styles.summaryLine}>
              <Text style={styles.summaryBullet}>•</Text>
              <Text style={styles.summaryText}>{b}</Text>
            </View>
          ))}
        </View>
      ) : null}
      <ChevronRight color={colors.textDim} size={16} style={styles.rowChevron} />
    </Pressable>
  );
}

function AudioPlayer({ url }: { url: string }) {
  const [sound, setSound] = useState<PlaybackSound | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    return () => {
      void sound?.unloadAsync();
    };
  }, [sound]);

  const toggle = useCallback(async () => {
    try {
      setError(false);
      if (playing) {
        await sound?.pauseAsync();
        setPlaying(false);
        return;
      }
      if (sound) {
        await sound.playAsync();
        setPlaying(true);
        return;
      }
      setLoading(true);
      const Audio = getAudio();
      if (!Audio) throw new Error('Audio playback is not available in this app build');
      await Audio.setAudioModeAsync({ playsInSilentModeIOS: true });
      const { sound: s } = await Audio.Sound.createAsync(
        { uri: url },
        { shouldPlay: true },
        (status) => {
          if (!status.isLoaded && status.error) setError(true);
        }
      );
      setSound(s);
      setPlaying(true);
      s.setOnPlaybackStatusUpdate((status) => {
        if (!status.isLoaded) return;
        if (status.didJustFinish) {
          setPlaying(false);
          void s.setPositionAsync(0);
        }
      });
    } catch {
      setError(true);
      setPlaying(false);
    } finally {
      setLoading(false);
    }
  }, [playing, sound, url]);

  return (
    <View style={styles.player}>
      <Pressable
        onPress={toggle}
        style={({ pressed }) => [styles.playButton, pressed && styles.pressed]}
      >
        {loading ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : playing ? (
          <Square color="#fff" size={18} fill="#fff" />
        ) : (
          <Play color="#fff" size={18} fill="#fff" />
        )}
      </Pressable>
      <View style={styles.playerMeta}>
        <Text style={styles.playerTitle}>Call Recording</Text>
        <Text style={styles.playerSub}>
          {error ? 'Recording unavailable' : playing ? 'Playing…' : 'Tap play to listen'}
        </Text>
      </View>
    </View>
  );
}

function DetailModal({
  call,
  transcript,
  loadingTranscript,
  onClose,
}: {
  call: Call | null;
  transcript: TranscriptLine[];
  loadingTranscript: boolean;
  onClose: () => void;
}) {
  if (!call) return null;
  const dialNumber = call.caller_number.replace(/[^+\d]/g, '');
  return (
    <Modal visible={!!call} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.modalSafe} edges={['top', 'bottom']}>
        <View style={styles.modalHeader}>
          <View style={styles.flex}>
            <Text style={styles.modalName}>{call.caller_name?.trim() || 'Unknown caller'}</Text>
            <Text style={styles.modalNumber}>{call.caller_number}</Text>
          </View>
          <Pressable
            onPress={onClose}
            style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}
          >
            <X color={colors.text} size={20} />
          </Pressable>
        </View>

        <FlatList
          data={transcript}
          keyExtractor={(t) => t.id}
          contentContainerStyle={styles.modalContent}
          ListHeaderComponent={
            <>
              <View style={styles.modalMetaRow}>
                <IntentBadge intent={call.intent} />
                <Text style={styles.modalMetaText}>
                  {formatDateTime(call.started_at ?? call.created_at)} ·{' '}
                  {formatDuration(call.duration_seconds)}
                </Text>
              </View>
              {call.summary ? (
                <View style={styles.modalSummary}>
                  {(call.summary ?? '')
                    .split('\n')
                    .map((l) => l.replace(/^[-•*\s]+/, '').trim())
                    .filter(Boolean)
                    .map((b, i) => (
                      <View key={i} style={styles.summaryLine}>
                        <Text style={styles.summaryBullet}>•</Text>
                        <Text style={styles.summaryText}>{b}</Text>
                      </View>
                    ))}
                </View>
              ) : null}
              {call.recording_url ? <AudioPlayer url={call.recording_url} /> : null}
              <Text style={styles.transcriptHeading}>Full Transcript</Text>
            </>
          }
          ListEmptyComponent={
            loadingTranscript ? (
              <ActivityIndicator color={colors.textDim} style={{ marginTop: 24 }} />
            ) : (
              <Text style={styles.noTranscript}>No transcript recorded for this call.</Text>
            )
          }
          renderItem={({ item }) => {
            const isAI = item.speaker === 'AI Agent';
            return (
              <View
                style={[
                  styles.bubbleRow,
                  {
                    justifyContent:
                      isAI || item.speaker === 'Owner' ? 'flex-end' : 'flex-start',
                  },
                ]}
              >
                <View
                  style={[
                    styles.bubble,
                    isAI || item.speaker === 'Owner' ? styles.bubbleAI : styles.bubbleCaller,
                  ]}
                >
                  <Text
                    style={
                      isAI || item.speaker === 'Owner'
                        ? styles.bubbleLabelAI
                        : styles.bubbleLabelCaller
                    }
                  >
                    {item.speaker === 'Owner' ? 'Owner' : isAI ? 'AI Agent' : 'Caller'}
                  </Text>
                  <Text style={styles.bubbleText}>{item.text}</Text>
                </View>
              </View>
            );
          }}
        />

        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => void Linking.openURL(`tel:${dialNumber}`)}
            style={({ pressed }) => [
              styles.actionButton,
              styles.actionPrimary,
              pressed && styles.pressed,
            ]}
          >
            <Phone color="#fff" size={18} />
            <Text style={styles.actionTextPrimary}>Call Back</Text>
          </Pressable>
          <Pressable
            onPress={() => void Linking.openURL(`sms:${dialNumber}`)}
            style={({ pressed }) => [
              styles.actionButton,
              styles.actionSecondary,
              pressed && styles.pressed,
            ]}
          >
            <MessageSquare color={colors.accent} size={18} />
            <Text style={styles.actionTextSecondary}>Text Back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

export default function InboxScreen() {
  const { error: settingsError, reload: reloadSettings, settings } = useAgentSettings();
  const [calls, setCalls] = useState<Call[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showStale, setShowStale] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [selected, setSelected] = useState<Call | null>(null);
  const [transcript, setTranscript] = useState<TranscriptLine[]>([]);
  const [loadingTranscript, setLoadingTranscript] = useState(false);

  const load = useCallback(async () => {
    const { data, error: err } = await queryWithRetry<Call[]>(() =>
      supabase
        .from('calls')
        .select('*')
        .eq('status', 'ended')
        .order('started_at', { ascending: false, nullsFirst: false })
        .limit(50)
    );
    if (err) {
      setError(err);
      if (!loading) {
        const cached = await cacheRead<Call[]>(CALLS_CACHE_KEY);
        if (cached && cached.length > 0) {
          setCalls(cached);
          setShowStale(true);
        }
      }
    } else {
      setError(null);
      setShowStale(false);
      setCalls(data ?? []);
      await cacheWrite(CALLS_CACHE_KEY, data ?? []);
    }
    setLoading(false);
    setRefreshing(false);
  }, [loading]);

  useEffect(() => {
    void load();
    const channel = supabase
      .channel('calls-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calls' }, () => {
        void load();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load]);

  const retryAll = useCallback(async () => {
    setRetrying(true);
    await Promise.all([load(), reloadSettings({ silent: true })]);
    setRetrying(false);
  }, [load, reloadSettings]);

  const openCall = useCallback((call: Call) => {
    setSelected(call);
    setTranscript([]);
    setLoadingTranscript(true);
    if (!call.call_id) {
      setLoadingTranscript(false);
      return;
    }
    void supabase
      .from('call_transcripts')
      .select('*')
      .eq('call_id', call.call_id)
      .order('created_at', { ascending: true })
      .then(({ data }) => {
        setTranscript((data ?? []) as TranscriptLine[]);
        setLoadingTranscript(false);
      });
  }, []);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Inbox</Text>
        <Text style={styles.headerSub}>{calls.length} completed calls</Text>
      </View>
      {error ? (
        <RetryBanner
          message="Couldn't load your calls"
          note={showStale ? 'Showing saved calls from your last visit.' : settingsError ?? undefined}
          onRetry={retryAll}
          busy={retrying}
        />
      ) : null}
      <FlatList
        data={calls}
        keyExtractor={(c) => c.id}
        renderItem={({ item }) => <CallRow call={item} onPress={() => openCall(item)} />}
        contentContainerStyle={styles.listContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              void load();
            }}
            tintColor={colors.textDim}
          />
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.textDim} style={{ marginTop: 60 }} />
          ) : (
            <View style={styles.empty}>
              <Phone color={colors.textDim} size={28} />
              <Text style={styles.emptyTitle}>No calls yet</Text>
              <Text style={styles.emptyText}>
                Completed calls with AI summaries will show up here. Run a simulated call from
                the Live Call tab to try it.
              </Text>
            </View>
          )
        }
      />
      <DetailModal
        call={selected}
        transcript={transcript}
        loadingTranscript={loadingTranscript}
        onClose={() => setSelected(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  flex: { flex: 1 },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
  headerTitle: { color: colors.text, fontFamily: font.bold, fontSize: 26 },
  headerSub: { color: colors.textDim, fontFamily: font.medium, fontSize: 13, marginTop: 2 },
  listContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  errorBox: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderColor: 'rgba(239,68,68,0.4)',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  errorText: { color: colors.red, fontFamily: font.semiBold, fontSize: 13 },
  row: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    marginBottom: spacing.md,
  },
  pressed: { opacity: 0.85 },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  rowWho: { flex: 1, marginRight: spacing.sm },
  rowName: { color: colors.text, fontFamily: font.semiBold, fontSize: 16 },
  rowNumber: { color: colors.textDim, fontFamily: font.medium, fontSize: 13, marginTop: 2 },
  intentBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill },
  intentText: { fontFamily: font.semiBold, fontSize: 12 },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.sm },
  rowMetaText: { color: colors.textDim, fontFamily: font.medium, fontSize: 12 },
  rowMetaDot: { color: colors.textDim, fontSize: 12 },
  missedTag: {
    color: colors.amber,
    fontFamily: font.semiBold,
    fontSize: 11,
    marginLeft: 6,
    backgroundColor: 'rgba(245,158,11,0.14)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    overflow: 'hidden',
  },
  summaryCard: {
    marginTop: spacing.md,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  summaryLine: { flexDirection: 'row', marginBottom: 4 },
  summaryBullet: { color: colors.accent, marginRight: 6, fontSize: 13, lineHeight: 20 },
  summaryText: {
    color: colors.text,
    fontFamily: font.regular,
    fontSize: 13,
    lineHeight: 20,
    flex: 1,
  },
  rowChevron: { position: 'absolute', right: spacing.md, top: spacing.lg + 4 },
  empty: { alignItems: 'center', paddingHorizontal: spacing.xl, paddingTop: 60 },
  emptyTitle: { color: colors.text, fontFamily: font.semiBold, fontSize: 16, marginTop: spacing.md },
  emptyText: {
    color: colors.textDim,
    fontFamily: font.regular,
    fontSize: 14,
    lineHeight: 21,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  modalSafe: { flex: 1, backgroundColor: colors.bg },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalName: { color: colors.text, fontFamily: font.bold, fontSize: 20 },
  modalNumber: { color: colors.textDim, fontFamily: font.medium, fontSize: 14, marginTop: 2 },
  closeButton: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    padding: 8,
    marginLeft: spacing.sm,
  },
  modalContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  modalMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
  },
  modalMetaText: { color: colors.textDim, fontFamily: font.medium, fontSize: 13 },
  modalSummary: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  transcriptHeading: {
    color: colors.textDim,
    fontFamily: font.semiBold,
    fontSize: 13,
    letterSpacing: 0.4,
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  bubbleRow: { flexDirection: 'row', marginBottom: 8 },
  bubble: { maxWidth: '82%', borderRadius: radius.lg, paddingVertical: 8, paddingHorizontal: 12 },
  bubbleCaller: { backgroundColor: colors.surfaceAlt, borderBottomLeftRadius: 4 },
  bubbleAI: { backgroundColor: colors.accentDim, borderBottomRightRadius: 4 },
  bubbleLabelCaller: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 11, marginBottom: 2 },
  bubbleLabelAI: { color: colors.accent, fontFamily: font.semiBold, fontSize: 11, marginBottom: 2 },
  bubbleText: { color: colors.text, fontFamily: font.regular, fontSize: 15, lineHeight: 21 },
  noTranscript: {
    color: colors.textDim,
    fontFamily: font.regular,
    fontSize: 14,
    textAlign: 'center',
    marginTop: 24,
  },
  player: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  playButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.accentDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playerMeta: { marginLeft: spacing.md, flex: 1 },
  playerTitle: { color: colors.text, fontFamily: font.semiBold, fontSize: 15 },
  playerSub: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  actionsRow: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  actionButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: radius.md,
  },
  actionPrimary: { backgroundColor: colors.accentDim },
  actionSecondary: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.accentDim,
  },
  actionTextPrimary: { color: '#fff', fontFamily: font.bold, fontSize: 15 },
  actionTextSecondary: { color: colors.accent, fontFamily: font.bold, fontSize: 15 },
});
