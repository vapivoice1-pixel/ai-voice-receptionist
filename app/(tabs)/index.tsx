import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PhoneCall, PhoneOff, PhoneOutgoing, Radio, Sparkles } from 'lucide-react-native';
import { useLiveCallWatcher } from '@/lib/useLiveCall';
import { colors, font, radius, spacing } from '@/lib/theme';
import { useLiveCall } from '@/lib/useLiveCall';
import { useTakeover } from '@/lib/useTakeover';
import { useAgentSettings } from '@/lib/useAgentSettings';
import { useSimulateCall } from '@/lib/useSimulateCall';
import type { TranscriptLine } from '@/lib/types';

function AudioPulse({ live }: { live: boolean }) {
  const bars = useMemo(() => [0.4, 0.7, 1.0, 0.7, 0.4], []);
  const anims = useRef(bars.map(() => new Animated.Value(0.3))).current;

  useEffect(() => {
    if (!live) {
      anims.forEach((a) => a.setValue(0.3));
      return;
    }
    const loops = anims.map((a, i) =>
      Animated.loop(
        Animated.sequence([
          Animated.timing(a, {
            toValue: bars[i],
            duration: 420 + i * 90,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.timing(a, {
            toValue: 0.3,
            duration: 420 + (bars.length - i) * 90,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
        ])
      )
    );
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [live, anims, bars]);

  return (
    <View style={styles.pulseRow}>
      {anims.map((a, i) => (
        <Animated.View
          key={i}
          style={[
            styles.pulseBar,
            { transform: [{ scaleY: a }] },
            { backgroundColor: live ? colors.red : colors.textDim },
          ]}
        />
      ))}
    </View>
  );
}

function useDuration(startedAt: Date | null, live: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  if (!startedAt || !live) return '0:00';
  const s = Math.max(0, Math.floor((now - startedAt.getTime()) / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toString().padStart(2, '0')}`;
}

function TranscriptBubble({ item }: { item: TranscriptLine }) {
  const isAI = item.speaker === 'AI Agent';
  const isOwner = item.speaker === 'Owner';
  const label = isAI ? 'AI Agent' : isOwner ? 'Owner (Break-In)' : 'Caller';
  return (
    <View
      style={[
        styles.bubbleRow,
        { justifyContent: isAI || isOwner ? 'flex-end' : 'flex-start' },
      ]}
    >
      <View style={[styles.bubble, isAI || isOwner ? styles.bubbleAI : styles.bubbleCaller]}>
        <Text style={isAI || isOwner ? styles.bubbleLabelAI : styles.bubbleLabelCaller}>
          {label}
        </Text>
        <Text style={isAI || isOwner ? styles.bubbleTextAI : styles.bubbleTextCaller}>
          {item.text}
        </Text>
      </View>
    </View>
  );
}

export default function LiveCallScreen() {
  const live = useLiveCall();
  const { settings } = useAgentSettings();
  const { takeoverStatus, takeoverMessage, breakIn } = useTakeover(live.callId);
  const { simulating, start } = useSimulateCall(live.startCall, live.status);
  const duration = useDuration(live.startedAt, live.status === 'live');
  const listRef = useRef<FlatList<TranscriptLine>>(null);
  const { ringing } = useLiveCallWatcher();

  const ownerPhone = settings?.owner_phone ?? '';

  useEffect(() => {
    if (live.transcript.length > 0) {
      listRef.current?.scrollToEnd({ animated: true });
    }
  }, [live.transcript.length]);

  const onBreakIn = useCallback(() => {
    void breakIn(ownerPhone);
  }, [breakIn, ownerPhone]);

  const isLive = live.status === 'live';

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.headerTitle}>
              {settings?.business_name?.trim() || 'AI Receptionist'}
            </Text>
            <View style={styles.badgeRow}>
              <View style={[styles.statusBadge, isLive ? styles.badgeLive : styles.badgeIdle]}>
                <View
                  style={[styles.statusDot, { backgroundColor: isLive ? '#FF6B6B' : colors.textDim }]}
                />
                <Text style={[styles.statusText, { color: isLive ? '#FF6B6B' : colors.textDim }]}>
                  {isLive ? 'Live Call Active' : ringing ? 'Ringing…' : 'Idle'}
                </Text>
              </View>
            </View>
          </View>
          <Pressable
            onPress={() => start('inbound')}
            disabled={isLive || simulating}
            style={({ pressed }) => [
              styles.simButton,
              (isLive || simulating) && styles.simButtonDisabled,
              pressed && styles.pressed,
            ]}
          >
            {simulating ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : (
              <>
                <Sparkles color={colors.accent} size={14} />
                <Text style={styles.simButtonText}>Simulate Call</Text>
              </>
            )}
          </Pressable>
        </View>

        {/* Caller card */}
        <View style={styles.callerCard}>
          <View style={styles.callerInfo}>
            <Text style={styles.callerLabel}>
              {live.direction === 'outbound' ? 'Outbound To' : 'Caller'}
            </Text>
            <Text style={styles.callerNumber}>{isLive ? live.callerNumber ?? 'Unknown' : '—'}</Text>
          </View>
          <AudioPulse live={isLive} />
          <View style={styles.timerBox}>
            <Text style={styles.timerLabel}>Duration</Text>
            <Text style={[styles.timerValue, isLive && styles.timerValueLive]}>{duration}</Text>
          </View>
        </View>

        {/* Transcript */}
        <View style={styles.transcriptHeader}>
          <Radio color={colors.textDim} size={14} />
          <Text style={styles.transcriptTitle}>
            Live Transcript{live.direction === 'outbound' ? ' · Outbound' : live.direction === 'inbound' ? ' · Inbound' : ''}
          </Text>
        </View>
        <FlatList
          ref={listRef}
          data={live.transcript}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <TranscriptBubble item={item} />}
          contentContainerStyle={styles.transcriptContent}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyText}>
                {isLive
                  ? 'Listening… transcript lines will appear here in real time.'
                  : 'No active call. Tap Simulate Call to test the live flow.'}
              </Text>
            </View>
          }
        />

        {/* Takeover feedback */}
        {takeoverMessage ? (
          <View
            style={[
              styles.takeoverFeedback,
              takeoverStatus === 'success' && styles.feedbackSuccess,
              takeoverStatus === 'error' && styles.feedbackError,
            ]}
          >
            <Text
              style={takeoverStatus === 'error' ? styles.feedbackTextError : styles.feedbackText}
            >
              {takeoverStatus === 'sending' ? '⏳ ' : takeoverStatus === 'success' ? '✓ ' : '⚠ '}
              {takeoverMessage}
            </Text>
          </View>
        ) : null}

        {/* Break-In button */}
        <View style={styles.footer}>
          {isLive ? (
            <Pressable
              onPress={onBreakIn}
              disabled={takeoverStatus === 'sending'}
              style={({ pressed }) => [
                styles.breakInButton,
                takeoverStatus === 'sending' && styles.breakInBusy,
                pressed && styles.pressed,
              ]}
            >
              {takeoverStatus === 'sending' ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <PhoneOff color="#fff" size={22} />
              )}
              <Text style={styles.breakInText}>
                {takeoverStatus === 'sending' ? 'Taking Over…' : 'Break In / Take Over Call'}
              </Text>
            </Pressable>
          ) : (
            <View style={styles.idleFooter}>
              <PhoneCall color={colors.textDim} size={18} />
              <Text style={styles.idleFooterText}>
                {ringing
                  ? 'Ringing — the agent is answering…'
                  : 'Waiting for the next call — inbound & outbound covered.'}
              </Text>
            </View>
          )}
        </View>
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
  headerTitle: {
    color: colors.text,
    fontFamily: font.bold,
    fontSize: 22,
    marginBottom: 6,
  },
  badgeRow: { flexDirection: 'row' },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  badgeLive: { backgroundColor: 'rgba(239,68,68,0.12)', borderColor: 'rgba(239,68,68,0.4)' },
  badgeIdle: { backgroundColor: colors.surface, borderColor: colors.border },
  statusDot: { width: 7, height: 7, borderRadius: 4, marginRight: 6 },
  statusText: { fontFamily: font.semiBold, fontSize: 12 },
  simButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.accentDim,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  simButtonDisabled: { opacity: 0.5 },
  simButtonText: { color: colors.accent, fontFamily: font.semiBold, fontSize: 13 },
  callerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    marginHorizontal: spacing.lg,
    marginTop: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  callerInfo: { flex: 1 },
  callerLabel: {
    color: colors.textDim,
    fontFamily: font.medium,
    fontSize: 12,
    marginBottom: 2,
  },
  callerNumber: { color: colors.text, fontFamily: font.bold, fontSize: 17 },
  pulseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    height: 28,
    marginHorizontal: spacing.sm,
  },
  pulseBar: { width: 4, borderRadius: 2, height: 28 },
  timerBox: { alignItems: 'flex-end' },
  timerLabel: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginBottom: 2 },
  timerValue: {
    color: colors.textDim,
    fontFamily: font.bold,
    fontSize: 17,
    fontVariant: ['tabular-nums'],
  },
  timerValueLive: { color: colors.text },
  transcriptHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm,
  },
  transcriptTitle: {
    color: colors.textDim,
    fontFamily: font.semiBold,
    fontSize: 13,
    letterSpacing: 0.4,
  },
  transcriptContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, flexGrow: 1 },
  bubbleRow: { flexDirection: 'row', marginBottom: 8 },
  bubble: { maxWidth: '82%', borderRadius: radius.lg, paddingVertical: 8, paddingHorizontal: 12 },
  bubbleCaller: { backgroundColor: colors.surfaceAlt, borderBottomLeftRadius: 4 },
  bubbleAI: { backgroundColor: colors.accentDim, borderBottomRightRadius: 4 },
  bubbleLabelCaller: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 11, marginBottom: 2 },
  bubbleLabelAI: { color: colors.accent, fontFamily: font.semiBold, fontSize: 11, marginBottom: 2 },
  bubbleTextCaller: { color: colors.text, fontFamily: font.regular, fontSize: 15, lineHeight: 21 },
  bubbleTextAI: { color: colors.text, fontFamily: font.regular, fontSize: 15, lineHeight: 21 },
  emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 40 },
  emptyText: {
    color: colors.textDim,
    fontFamily: font.regular,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 21,
  },
  takeoverFeedback: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    borderRadius: radius.md,
    padding: 10,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  feedbackSuccess: { backgroundColor: 'rgba(34,197,94,0.12)', borderColor: 'rgba(34,197,94,0.4)' },
  feedbackError: { backgroundColor: 'rgba(239,68,68,0.12)', borderColor: 'rgba(239,68,68,0.4)' },
  feedbackText: { color: colors.green, fontFamily: font.semiBold, fontSize: 13 },
  feedbackTextError: { color: colors.red, fontFamily: font.semiBold, fontSize: 13 },
  footer: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  breakInButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: colors.red,
    borderRadius: radius.lg,
    paddingVertical: 16,
  },
  breakInBusy: { opacity: 0.7 },
  breakInText: { color: '#fff', fontFamily: font.bold, fontSize: 16 },
  idleFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  idleFooterText: {
    color: colors.textDim,
    fontFamily: font.medium,
    fontSize: 13,
    flexShrink: 1,
  },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
});
