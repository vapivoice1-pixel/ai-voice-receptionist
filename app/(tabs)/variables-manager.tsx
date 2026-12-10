import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Plus, Variable } from 'lucide-react-native';
import { colors, font, radius, spacing } from '@/lib/theme';
import { PRESET_VARIABLES, type DynamicVariable } from '@/lib/presets';

export function insertVariable(text: string, key: string, cursorAtEnd = true): string {
  return cursorAtEnd ? `${text}${text.endsWith(' ') || text === '' ? '' : ' '}{{${key}}}` : text;
}

export function VariablesManager({
  variables,
  onChange,
  onInsert,
}: {
  variables: DynamicVariable[];
  onChange: (vars: DynamicVariable[]) => void;
  onInsert: (key: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [newKey, setNewKey] = useState('');
  const [newFallback, setNewFallback] = useState('');

  const all = [...PRESET_VARIABLES, ...variables.filter((v) => !PRESET_VARIABLES.some((p) => p.key === v.key))];

  const add = () => {
    const key = newKey.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    if (!key) return;
    onChange([...variables.filter((v) => v.key !== key), { key, fallback: newFallback.trim() }]);
    setNewKey('');
    setNewFallback('');
    setAdding(false);
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Variable color={colors.amber} size={16} />
        <Text style={styles.title}>Dynamic Variables</Text>
      </View>
      <View style={styles.chipsWrap}>
        {all.map((v) => (
          <Pressable key={v.key} onPress={() => onInsert(v.key)} style={({ pressed }) => [styles.chip, pressed && styles.pressed]}>
            <Text style={styles.chipText}>{`{{${v.key}}}`}</Text>
          </Pressable>
        ))}
        <Pressable onPress={() => setAdding((a) => !a)} style={[styles.chip, styles.chipAdd, adding && styles.chipActive]}>
          <Plus color={colors.accent} size={13} />
          <Text style={[styles.chipText, styles.chipAddText]}>Custom</Text>
        </Pressable>
      </View>
      {adding ? (
        <View style={styles.addRow}>
          <TextInput
            style={[styles.input, styles.keyInput]}
            value={newKey}
            onChangeText={setNewKey}
            placeholder="variable_key"
            placeholderTextColor={colors.textDim}
            autoCapitalize="none"
          />
          <TextInput
            style={styles.input}
            value={newFallback}
            onChangeText={setNewFallback}
            placeholder="Fallback default"
            placeholderTextColor={colors.textDim}
          />
          <Pressable onPress={add} style={({ pressed }) => [styles.addButton, pressed && styles.pressed]}>
            <Text style={styles.addText}>Add</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: spacing.sm },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  title: { color: colors.text, fontFamily: font.semiBold, fontSize: 13 },
  chipsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  chipActive: { borderColor: colors.accent },
  chipText: { color: colors.amber, fontFamily: font.semiBold, fontSize: 11 },
  chipAddText: { color: colors.accent },
  chipAdd: { borderColor: colors.accentDim },
  addRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  input: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    color: colors.text,
    fontFamily: font.regular,
    fontSize: 13,
  },
  keyInput: { flexShrink: 1, flexGrow: 0, width: 120 },
  addButton: {
    backgroundColor: colors.accentDim,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    justifyContent: 'center',
  },
  addText: { color: '#fff', fontFamily: font.bold, fontSize: 13 },
  pressed: { opacity: 0.85 },
});
