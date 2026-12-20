import { Redirect } from 'expo-router';

/**
 * Native fallback: iOS and Android launch directly into BeeReady ครูผู้ช่วย (`/kru`).
 * On web, Metro resolves `landing-screen.web.tsx` with full semantic HTML5 & Schema.org JSON-LD.
 */
export function LandingScreen() {
  return <Redirect href="/kru" />;
}
