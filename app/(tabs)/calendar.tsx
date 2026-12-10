import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CalendarDays, Clock, Phone, RefreshCw } from 'lucide-react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { colors, font, radius, spacing } from '@/lib/theme';
import { supabase } from '@/lib/supabase';
import { useAgentSettings } from '@/lib/useAgentSettings';
import { cacheRead, cacheWrite, queryWithRetry } from '@/lib/resilient';
import { RetryBanner } from '@/components/RetryBanner';
import { formatAppointmentTime, type Appointment } from '@/lib/types';

const STATUS_STYLES: Record<Appointment['status'], { bg: string; fg: string }> = {
  Confirmed: { bg: 'rgba(34,197,94,0.14)', fg: colors.green },
  Pending: { bg: 'rgba(245,158,11,0.14)', fg: colors.amber },
  Cancelled: { bg: 'rgba(239,68,68,0.14)', fg: colors.red },
};

const HOURS_OPTIONS = [
  'Mon–Fri 9:00 AM – 5:00 PM',
  'Mon–Fri 8:00 AM – 6:00 PM',
  'Mon–Sat 9:00 AM – 6:00 PM',
  'Mon–Sun 8:00 AM – 8:00 PM',
];

const GCAL_SYNC_KEY = 'gcal_sync_enabled';
const APPTS_CACHE_KEY = 'appointments_cache';

function AppointmentRow({ appt }: { appt: Appointment }) {
  const s = STATUS_STYLES[appt.status] ?? STATUS_STYLES.Confirmed;
  const date = new Date(appt.starts_at);
  return (
    <View style={styles.row}>
      <View style={styles.dateBox}>
        <Text style={styles.dateWeekday}>
          {date.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase()}
        </Text>
        <Text style={styles.dateDay}>{date.getDate()}</Text>
        <Text style={styles.dateMonth}>
          {date.toLocaleDateString('en-US', { month: 'short' }).toUpperCase()}
        </Text>
      </View>
      <View style={styles.rowBody}>
        <Text style={styles.rowName}>{appt.client_name}</Text>
        <Text style={styles.rowDetail}>
          {appt.service?.trim() || 'Appointment'} · {appt.client_phone}
        </Text>
        <View style={styles.rowMeta}>
          <Clock color={colors.textDim} size={12} />
          <Text style={styles.rowMetaText}>{formatAppointmentTime(appt.starts_at)}</Text>
          <View style={[styles.statusBadge, { backgroundColor: s.bg }]}>
            <Text style={[styles.statusText, { color: s.fg }]}>{appt.status}</Text>
          </View>
        </View>
      </View>
      <Pressable
        onPress={() => {
          void import('react-native').then(({ Linking }) =>
            Linking.openURL(`tel:${appt.client_phone.replace(/[^+\d]/g, '')}`)
          );
        }}
        style={({ pressed }) => [styles.callMini, pressed && styles.pressed]}
      >
        <Phone color={colors.accent} size={16} />
      </Pressable>
    </View>
  );
}

export default function CalendarScreen() {
  const { settings, saveSettings, error: settingsError, reload: reloadSettings } = useAgentSettings();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showStale, setShowStale] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [gcalSync, setGcalSync] = useState(false);
  const [showHours, setShowHours] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(GCAL_SYNC_KEY).then((v) => setGcalSync(v === '1'));
  }, []);

  const load = useCallback(async () => {
    const { data, error: err } = await queryWithRetry<Appointment[]>(() =>
      supabase
        .from('appointments')
        .select('*')
        .order('starts_at', { ascending: true })
        .limit(100)
    );
    if (err) {
      setError(err);
      if (!loading) {
        const cached = await cacheRead<Appointment[]>(APPTS_CACHE_KEY);
        if (cached && cached.length > 0) {
          setAppointments(cached);
          setShowStale(true);
        }
      }
    } else {
      setError(null);
      setShowStale(false);
      setAppointments(data ?? []);
      await cacheWrite(APPTS_CACHE_KEY, data ?? []);
    }
    setLoading(false);
    setRefreshing(false);
  }, [loading]);

  useEffect(() => {
    void load();
    const channel = supabase
      .channel('appointments-changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'appointments' },
        () => {
          void load();
        }
      )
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

  const toggleGcal = useCallback((value: boolean) => {
    setGcalSync(value);
    void AsyncStorage.setItem(GCAL_SYNC_KEY, value ? '1' : '0');
  }, []);

  const upcoming = useMemo(
    () =>
      appointments.filter(
        (a) => new Date(a.starts_at).getTime() >= Date.now() - 12 * 60 * 60 * 1000
      ),
    [appointments]
  );

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Calendar</Text>
        <Text style={styles.headerSub}>{upcoming.length} upcoming appointments</Text>
      </View>

      <View style={styles.configCard}>
        <View style={styles.configRow}>
          <View style={styles.configInfo}>
            <CalendarDays color={colors.accent} size={18} />
            <View style={styles.configText}>
              <Text style={styles.configTitle}>Google Calendar Sync</Text>
              <Text style={styles.configSub}>
                {gcalSync ? 'Bookings flow to your calendar' : 'Sync is off'}
              </Text>
            </View>
          </View>
          <Switch
            value={gcalSync}
            onValueChange={toggleGcal}
            trackColor={{ false: colors.border, true: colors.accentDim }}
            thumbColor={gcalSync ? colors.accent : colors.textDim}
          />
        </View>
        <View style={styles.divider} />
        <Pressable onPress={() => setShowHours((v) => !v)} style={styles.configRow}>
          <View style={styles.configInfo}>
            <Clock color={colors.amber} size={18} />
            <View style={styles.configText}>
              <Text style={styles.configTitle}>Business Hours</Text>
              <Text style={styles.configSub}>{settings?.business_hours || 'Not set'}</Text>
            </View>
          </View>
          <RefreshCw color={colors.textDim} size={16} />
        </Pressable>
        {showHours ? (
          <View style={styles.hoursList}>
            {HOURS_OPTIONS.map((opt) => {
              const active = settings?.business_hours === opt;
              return (
                <Pressable
                  key={opt}
                  onPress={() => {
                    setShowHours(false);
                    void saveSettings({ business_hours: opt });
                  }}
                  style={({ pressed }) => [styles.hoursOption, pressed && styles.pressed]}
                >
                  <Text style={[styles.hoursText, active && styles.hoursTextActive]}>
                    {opt}
                  </Text>
                  {active ? <View style={styles.hoursDot} /> : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </View>

      {error ? (
        <RetryBanner
          message="Couldn't load appointments"
          note={showStale ? 'Showing saved appointments from your last visit.' : settingsError ?? undefined}
          onRetry={retryAll}
          busy={retrying}
        />
      ) : null}

      <FlatList
        data={appointments}
        keyExtractor={(a) => a.id}
        renderItem={({ item }) => <AppointmentRow appt={item} />}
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
              <CalendarDays color={colors.textDim} size={28} />
              <Text style={styles.emptyTitle}>No appointments booked</Text>
              <Text style={styles.emptyText}>
                When the AI agent books a caller, it appears here instantly.
              </Text>
            </View>
          )
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, paddingBottom: spacing.sm },
  headerTitle: { color: colors.text, fontFamily: font.bold, fontSize: 26 },
  headerSub: { color: colors.textDim, fontFamily: font.medium, fontSize: 13, marginTop: 2 },
  configCard: {
    marginHorizontal: spacing.lg,
    marginBottom: spacing.md,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
  },
  configRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  configInfo: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  configText: { marginLeft: spacing.md, flex: 1 },
  configTitle: { color: colors.text, fontFamily: font.semiBold, fontSize: 15 },
  configSub: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  divider: { height: 1, backgroundColor: colors.border },
  hoursList: { paddingBottom: spacing.sm },
  hoursOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    paddingHorizontal: spacing.sm,
    borderRadius: radius.sm,
  },
  hoursText: { color: colors.textDim, fontFamily: font.medium, fontSize: 14 },
  hoursTextActive: { color: colors.accent, fontFamily: font.semiBold },
  hoursDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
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
  listContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  pressed: { opacity: 0.85 },
  dateBox: {
    width: 52,
    alignItems: 'center',
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    paddingVertical: 8,
    marginRight: spacing.md,
  },
  dateWeekday: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 10, letterSpacing: 1 },
  dateDay: { color: colors.text, fontFamily: font.bold, fontSize: 20, lineHeight: 24 },
  dateMonth: { color: colors.accent, fontFamily: font.semiBold, fontSize: 10, letterSpacing: 1 },
  rowBody: { flex: 1 },
  rowName: { color: colors.text, fontFamily: font.semiBold, fontSize: 15 },
  rowDetail: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  rowMetaText: { color: colors.textDim, fontFamily: font.medium, fontSize: 12 },
  statusBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
    marginLeft: 4,
  },
  statusText: { fontFamily: font.semiBold, fontSize: 11 },
  callMini: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.accentDim,
    borderRadius: radius.pill,
    padding: 10,
    marginLeft: spacing.sm,
  },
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
});
