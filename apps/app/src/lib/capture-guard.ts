import { useEffect } from 'react';
import { preventScreenCaptureAsync, allowScreenCaptureAsync } from 'expo-screen-capture';

/**
 * Native app: blocks screenshots and screen recording while a lesson is open (Android FLAG_SECURE;
 * iOS blanks the screen while it is being recorded or mirrored). The web version is capture-guard.web.ts.
 */
export function useCaptureGuard(): void {
  useEffect(() => {
    const key = 'lesson';
    preventScreenCaptureAsync(key).catch(() => undefined);
    return () => {
      allowScreenCaptureAsync(key).catch(() => undefined);
    };
  }, []);
}
