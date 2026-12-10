import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { AlertTriangle, RefreshCw } from 'lucide-react-native';
import { colors, font, radius, spacing } from '@/lib/theme';

export function RetryBanner({
  message,
  note,
  onRetry,
  busy,
}: {
  message: string;
  note?: string;
  onRetry: () => void;
  busy?: boolean;
}) {
  return (
    <View style={styles.box}>
      <AlertTriangle color={colors.amber} size={18} />
      <View style={styles.textWrap}>
        <Text style={styles.title}>{message}</Text>
        {note ? <Text style={styles.note}>{note}</Text> : null}
      </View>
      <Pressable
        onPress={onRetry}
        disabled={busy}
        style={({ pressed }) => [styles.button, busy && styles.busy, pressed && styles.pressed]}
      >
        {busy ? (
          <ActivityIndicator size="small" color="#fff" />
        ) : (
          <RefreshCw color="#fff" size={13} />
        )}
        <Text style={styles.buttonText}>{busy ? 'Retrying' : 'Retry'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(245,158,11,0.10)',
    borderColor: 'rgba(245,158,11,0.4)',
    borderWidth: 1,
    borderRadius: radius.md,
    padding: spacing.md,
    marginHorizontal: spacing.lg,
    marginBottom: spacing.sm,
  },
  textWrap: { flex: 1, marginHorizontal: spacing.md },
  title: { color: colors.text, fontFamily: font.semiBold, fontSize: 13 },
  note: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  button: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.accentDim,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  busy: { opacity: 0.7 },
  buttonText: { color: '#fff', fontFamily: font.semiBold, fontSize: 12 },
  pressed: { opacity: 0.85 },
});
