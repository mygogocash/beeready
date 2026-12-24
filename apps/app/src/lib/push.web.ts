/** The website and the LINE mini app have no phone push: notices reach them in the inbox (and LINE, email). */
export const pushSupported = false;
export type PushPermission = 'granted' | 'denied' | 'undetermined';
export async function pushPermission(): Promise<PushPermission> {
  return 'denied';
}
export async function enablePush(): Promise<boolean> {
  return false;
}
export async function syncPushToken(): Promise<void> {}
export async function unregisterPushToken(): Promise<void> {}
export function usePushRouting(_userId: string | null | undefined) {}
