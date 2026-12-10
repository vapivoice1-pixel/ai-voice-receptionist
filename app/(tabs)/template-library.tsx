import { useCallback, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Search, X } from 'lucide-react-native';
import { colors, font, radius, spacing } from '@/lib/theme';
import { searchTemplates, INDUSTRY_CATEGORIES, type IndustryTemplate } from '@/lib/industryTemplates';

export function TemplateLibraryModal({
  visible,
  onClose,
  onUse,
  initialType,
}: {
  visible: boolean;
  onClose: () => void;
  onUse: (tpl: IndustryTemplate) => void;
  initialType: 'inbound' | 'outbound';
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const results = searchTemplates(query, category).slice(0, 60);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <Text style={styles.title}>Business Template Library</Text>
          <Pressable onPress={onClose} style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
            <X color={colors.text} size={20} />
          </Pressable>
        </View>
        <View style={styles.searchBox}>
          <Search color={colors.textDim} size={16} />
          <TextInput
            style={styles.searchInput}
            value={query}
            onChangeText={setQuery}
            placeholder="Search industries…"
            placeholderTextColor={colors.textDim}
          />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          {INDUSTRY_CATEGORIES.map((c) => (
            <Pressable
              key={c}
              onPress={() => setCategory(category === c ? null : c)}
              style={[styles.chip, category === c && styles.chipActive]}
            >
              <Text style={[styles.chipText, category === c && styles.chipTextActive]}>{c}</Text>
            </Pressable>
          ))}
        </ScrollView>
        <ScrollView contentContainerStyle={styles.list}>
          {results.map((tpl) => (
            <View key={tpl.id} style={styles.card}>
              <Text style={styles.name}>{tpl.name}</Text>
              <Text style={styles.cat}>{tpl.category} · {initialType} starter script</Text>
              <Text style={styles.preview} numberOfLines={2}>
                {initialType === 'inbound' ? tpl.inboundPrompt : tpl.outboundPrompt}
              </Text>
              <Pressable
                onPress={() => {
                  onUse(tpl);
                  onClose();
                }}
                style={({ pressed }) => [styles.useButton, pressed && styles.pressed]}
              >
                <Text style={styles.useText}>Use Template</Text>
              </Pressable>
            </View>
          ))}
          {results.length === 0 ? (
            <Text style={styles.empty}>No templates match. Try a different search.</Text>
          ) : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
  },
  title: { color: colors.text, fontFamily: font.bold, fontSize: 20 },
  close: {
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.pill,
    padding: 8,
  },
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
    marginHorizontal: spacing.lg,
  },
  searchInput: { flex: 1, color: colors.text, fontFamily: font.regular, fontSize: 14 },
  chips: { paddingHorizontal: spacing.lg, gap: 8, paddingVertical: spacing.sm },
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
  list: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    padding: spacing.md,
    marginBottom: spacing.md,
  },
  name: { color: colors.text, fontFamily: font.semiBold, fontSize: 15 },
  cat: { color: colors.textDim, fontFamily: font.medium, fontSize: 12, marginTop: 2 },
  preview: {
    color: colors.textDim,
    fontFamily: font.regular,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 6,
  },
  useButton: {
    alignSelf: 'flex-start',
    backgroundColor: colors.accentDim,
    borderRadius: radius.pill,
    paddingHorizontal: 16,
    paddingVertical: 8,
    marginTop: 10,
  },
  useText: { color: '#fff', fontFamily: font.bold, fontSize: 13 },
  empty: {
    color: colors.textDim,
    fontFamily: font.regular,
    fontSize: 14,
    textAlign: 'center',
    marginTop: 32,
  },
  pressed: { opacity: 0.85 },
});
