import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { kruApi } from './kru-api';
import { refreshNotices } from './kru-notices';

/**
 * Phone push (L, 2026-12-21): the iPhone / Android app asks once, with our own sheet first
 * (components/kru/notice-ask.tsx), then the system pop-up. The Expo push token goes to the server
 * (POST /api/kru/notices/push), which sends through Expo's push service. A tapped notification opens
 * the page it is about.
 */
export const pushSupported = true;

// Show a notice that arrives while the app is open as a banner too.
Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

export type PushPermission = 'granted' | 'denied' | 'undetermined';

export async function pushPermission(): Promise<PushPermission> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
}

function projectId(): string | undefined {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  return extra?.eas?.projectId ?? Constants.easConfig?.projectId;
}

/** Asks for permission if needed and sends this phone's token to the server. True when push is on. */
export async function enablePush(): Promise<boolean> {
  let status = await pushPermission();
  if (status === 'undetermined') {
    const r = await Notifications.requestPermissionsAsync();
    status = r.granted ? 'granted' : 'denied';
  }
  if (status !== 'granted') return false;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'BeeReady', importance: Notifications.AndroidImportance.DEFAULT });
  }
  const token = (await Notifications.getExpoPushTokenAsync({ projectId: projectId() })).data;
  await kruApi.savePushToken(token, Platform.OS);
  return true;
}

/** After sign-in: if the learner already allowed push, (re)send this phone's token. */
export async function syncPushToken(): Promise<void> {
  if ((await pushPermission()) !== 'granted') return;
  const token = (await Notifications.getExpoPushTokenAsync({ projectId: projectId() })).data;
  await kruApi.savePushToken(token, Platform.OS);
}

let listening = false;
let syncedFor: string | null = null;

/**
 * Opens the page a tapped notification points at, refreshes the inbox when one arrives, and sends
 * this phone's token once per signed-in learner. Installed once for the app's life (every page's
 * header calls it).
 */
export function usePushRouting(userId: string | null | undefined) {
  useEffect(() => {
    if (!userId) return;
    if (syncedFor !== userId) {
      syncedFor = userId;
      void syncPushToken().catch(() => undefined);
    }
    if (listening) return;
    listening = true;
    let handled: string | null = null;
    const open = (r: Notifications.NotificationResponse | null) => {
      if (!r || r.notification.request.identifier === handled) return;
      handled = r.notification.request.identifier;
      const href = r.notification.request.content.data?.href;
      if (typeof href === 'string' && href.startsWith('/')) router.push(href as never);
    };
    void Notifications.getLastNotificationResponseAsync().then(open).catch(() => undefined);
    Notifications.addNotificationResponseReceivedListener(open);
    Notifications.addNotificationReceivedListener(() => void refreshNotices(true));
  }, [userId]);
}
