import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import type { AgentSettings } from './types';

export const ANDROID_CHANNEL_ID = 'calls';

// Show alerts while the app is open too (the owner wants to know a call started).
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export interface PushRegistration {
  token: string | null;
  /** Human-readable reason when no token was obtained. Never thrown. */
  reason?: string;
}

/**
 * Asks for notification permission and returns this device's Expo push token.
 * Never throws: denied permission, simulators, missing EAS project id and
 * offline all come back as { token: null, reason }.
 */
export async function registerForPushNotifications(): Promise<PushRegistration> {
  try {
    if (Platform.OS === 'web') return { token: null, reason: 'Push is not available on web.' };

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
        name: 'Calls & appointments',
        importance: Notifications.AndroidImportance.HIGH,
      });
    }

    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== 'granted') {
      const asked = await Notifications.requestPermissionsAsync();
      status = asked.status;
    }
    if (status !== 'granted') return { token: null, reason: 'Notification permission was not granted.' };

    const projectId: string | undefined =
      Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const result = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    return { token: result.data };
  } catch (err) {
    return { token: null, reason: err instanceof Error ? err.message : 'Could not get a push token.' };
  }
}

/**
 * Registers this device once per app launch after onboarding is complete (so the
 * permission prompt appears when setup finishes, not over the wizard) and stores the
 * token on agent_settings when it changed. Failures are silent: push is a nicety.
 */
export function usePushRegistration(
  settings: AgentSettings | null,
  saveSettings: (patch: Partial<Pick<AgentSettings, 'expo_push_token'>>) => Promise<{ error: string | null }>
) {
  const attempted = useRef(false);
  const ready = !!settings?.onboarding_completed;
  const stored = settings?.expo_push_token ?? null;

  useEffect(() => {
    if (!ready || attempted.current) return;
    attempted.current = true;
    void (async () => {
      const { token } = await registerForPushNotifications();
      if (token && token !== stored) await saveSettings({ expo_push_token: token });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
}
