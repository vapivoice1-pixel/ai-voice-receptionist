import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Check, PhoneCall } from 'lucide-react-native';
import { colors, font, radius, spacing } from '@/lib/theme';
import { supabase } from '@/lib/supabase';
import type { DynamicVariable } from '@/lib/presets';
import type { WrapperConfig } from '@/lib/types';

/**
 * Quick Dialer: places an outbound call through the start-outbound-call edge
 * function using the shared Telnyx phone number and outbound assistant.
 */
export function QuickDialer({
  variables,
  outboundConfig,
  telnyxPhoneNumberId,
}: {
  variables: DynamicVariable[];
  outboundConfig: Partial<WrapperConfig>;
  telnyxPhoneNumberId: string | null;
}) {
  const [target, setTarget] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [calling, setCalling] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  const filledVariables = useMemo(
    () => variables.filter((v) => Object.keys(values).some((k) => k === v.key)),
    [variables, values]
  );

  const callNow = useCallback(async () => {
    const number = target.replace(/[^+\d]/g, '');
    if (number.length < 7) {
      setResult({ ok: false, message: 'Enter a valid phone number to call.' });
      return;
    }
    setCalling(true);
    setResult(null);
    try {
      const dynamicVariables: Record<string, string> = {};
      filledVariables.forEach((v) => {
        dynamicVariables[v.key] = values[v.key] ?? v.fallback;
      });
      const response = await supabase.functions.invoke('start-outbound-call', {
        body: {
          phone_number: number,
          telnyx_phone_number_id: telnyxPhoneNumberId,
          assistant_config: outboundConfig,
          dynamic_variables: dynamicVariables,
        },
      });
      if (response.error) {
        const message =
          typeof response.error.message === 'string' && response.error.message.length > 0
            ? response.error.message
            : 'The call service did not respond.';
        setResult({ ok: false, message });
      } else {
        setResult({ ok: true, message: 'Dialing now — watch the Live Call tab.' });
        setTarget('');
        setValues({});
      }
    } catch {
      setResult({ ok: false, message: 'Network problem — check your connection and retry.' });
    } finally {
      setCalling(false);
    }
  }, [filledVariables, outboundConfig, target, telnyxPhoneNumberId, values]);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <PhoneCall color={colors.green} size={16} />
        <Text style={styles.title}>Place Outbound Call</Text>
      </View>
      <TextInput
        style={styles.input}
        value={target}
        onChangeText={setTarget}
        placeholder="+1 555 123 4567"
        placeholderTextColor={colors.textDim}
        keyboardType="phone-pad"
      />
      {variables.length > 0 ? (
        <View style={{ marginTop: spacing.sm }}>
          <Text style={styles.subLabel}>Variables for this call</Text>
          {variables.map((v) => (
            <TextInput
              key={v.key}
              style={styles.varInput}
              value={values[v.key] ?? ''}
              onChangeText={(t) => setValues((prev) => ({ ...prev, [v.key]: t }))}
              placeholder={`{{${v.key}}} (default: ${v.fallback})`}
              placeholderTextColor={colors.textDim}
            />
          ))}
        </View>
      ) : null}
      <Pressable
        onPress={callNow}
        disabled={calling}
        style={({ pressed }) => [
          styles.callButton,
          calling && styles.buttonDisabled,
          pressed && styles.pressed,
        ]}
      >
        {calling ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <>
            <PhoneCall color="#fff" size={16} />
            <Text style={styles.callText}>Call Now</Text>
          </>
        )}
      </Pressable>
      {result ? (
        <Text style={result.ok ? styles.okText : styles.errText}>{result.message}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginTop: spacing.md,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  title: { color: colors.text, fontFamily: font.semiBold, fontSize: 14 },
  subLabel: { color: colors.textDim, fontFamily: font.semiBold, fontSize: 12, marginBottom: 6 },
  input: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: colors.text,
    fontFamily: font.regular,
    fontSize: 15,
  },
  varInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: colors.text,
    fontFamily: font.regular,
    fontSize: 13,
    marginBottom: 6,
  },
  callButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.green,
    borderRadius: radius.sm,
    paddingVertical: 12,
    marginTop: spacing.sm,
  },
  buttonDisabled: { opacity: 0.7 },
  callText: { color: '#fff', fontFamily: font.bold, fontSize: 14 },
  okText: { color: colors.green, fontFamily: font.semiBold, fontSize: 12, marginTop: 8 },
  errText: { color: colors.red, fontFamily: font.semiBold, fontSize: 12, marginTop: 8 },
  pressed: { opacity: 0.85 },
  check: { marginRight: 6 },
});
