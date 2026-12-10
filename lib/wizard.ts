import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import * as Speech from 'expo-speech';
import { VOICE_PREVIEWS } from './presets';
import type { IndustryTemplate } from './industryTemplates';

/**
 * Builds a customized greeting and system prompt from the multi-source
 * knowledge inputs (website scan, voice instructions, pasted FAQs, files) and
 * the chosen industry template.
 */
export function synthesizePrompt(input: {
  template: IndustryTemplate | null;
  businessName: string;
  wrapperType: 'inbound' | 'outbound';
  website: string;
  notes: string;
  voiceInstructions: string;
  files: { name: string; summary: string }[];
}): { greeting: string; systemPrompt: string } {
  const base = input.template ?? null;
  const greeting =
    (base?.greeting ?? `Thanks for calling ${input.businessName || 'our business'}!`).replace(
      /\{\{business_name\}\}/g,
      input.businessName || 'our business'
    );

  const script = input.wrapperType === 'inbound' ? base?.inboundPrompt : base?.outboundPrompt;
  const knowledge: string[] = [];
  if (input.website) knowledge.push(`Business website: ${input.website} (scan for services, hours, and pricing).`);
  if (input.notes) knowledge.push(`FAQs & hours provided by the owner:\n${input.notes}`);
  if (input.voiceInstructions) knowledge.push(`Owner's spoken instructions: ${input.voiceInstructions}`);
  if (input.files.length > 0) {
    knowledge.push(
      `Attached documents: ${input.files.map((f) => `${f.name} (${f.summary})`).join('; ')}`
    );
  }

  const systemPrompt = [
    script ?? 'You are a friendly, professional phone receptionist.',
    `You answer for ${input.businessName || 'the business'}.`,
    'Always capture the caller\'s name and phone number when relevant.',
    knowledge.length > 0 ? `\nKNOWLEDGE:\n${knowledge.join('\n')}` : '',
    '\nIf you do not know an answer, take a message and tell the caller the owner will follow up.',
  ]
    .filter(Boolean)
    .join('\n\n');

  return { greeting, systemPrompt };
}

export function useVoicePreview() {
  const [playing, setPlaying] = useState<string | null>(null);
  const playingRef = useRef<string | null>(null);

  const playPreview = useCallback((presetId: string) => {
    const text = VOICE_PREVIEWS[presetId] ?? 'Hello, this is a voice preview.';
    if (playingRef.current) {
      Speech.stop();
      if (playingRef.current === presetId) {
        playingRef.current = null;
        setPlaying(null);
        return;
      }
    }
    playingRef.current = presetId;
    setPlaying(presetId);
    Speech.speak(text, {
      rate: 1.0,
      pitch: 1.0,
      onDone: () => {
        playingRef.current = null;
        setPlaying(null);
      },
      onError: () => {
        playingRef.current = null;
        setPlaying(null);
      },
    });
  }, []);

  return { playing, playPreview };
}

export function useFileUpload() {
  const [files, setFiles] = useState<{ name: string; summary: string }[]>([]);

  const pickFile = useCallback(async () => {
    try {
      const DocumentPicker = await import('expo-document-picker');
      const result = await DocumentPicker.getDocumentAsync({
        type: ['application/pdf', 'text/plain', 'application/msword', 'text/csv'],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      setFiles((prev) => [
        ...prev,
        { name: asset.name, summary: `Ready to scan (${Math.round((asset.size ?? 0) / 1024)} KB)` },
      ]);
    } catch {
      Alert.alert('Upload failed', 'Could not pick that file. Try a PDF, TXT, DOCX, or CSV.');
    }
  }, []);

  const removeFile = useCallback((name: string) => {
    setFiles((prev) => prev.filter((f) => f.name !== name));
  }, []);

  return { files, pickFile, removeFile };
}
