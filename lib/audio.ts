import type { Audio as AudioNamespace } from 'expo-av';

/**
 * Crash-proof access to expo-av.
 *
 * Expo Go for SDK 55+ no longer ships the ExponentAV native module, so a plain
 * `import 'expo-av'` throws "Cannot find native module 'ExponentAV'" the moment a
 * screen that imports it loads, and takes the whole app down. Loading it lazily
 * inside try/catch turns that into "audio unavailable" that callers can handle.
 *
 * Builds that do include the native module (development / production builds) get
 * full playback; everywhere else callers fall back (device voice, error message).
 */
export type PlaybackSound = InstanceType<typeof AudioNamespace.Sound>;

let cached: typeof AudioNamespace | null | undefined;

export function getAudio(): typeof AudioNamespace | null {
  if (cached !== undefined) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-av') as { Audio?: typeof AudioNamespace };
    cached = mod.Audio ?? null;
  } catch {
    cached = null;
  }
  return cached;
}
