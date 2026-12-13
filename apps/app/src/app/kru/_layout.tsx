import { Stack } from 'expo-router';
import { useEffect } from 'react';

import { useKruFonts } from '@/lib/fonts';

/**
 * The ครูผู้ช่วย app (the approved designs, final style). Each page draws its own header and footer
 * (KruPage). Loads Space Grotesk + Sarabun; on web text paints with the fallback, then swaps.
 */
export default function KruLayout() {
  useKruFonts();
  // global.css scopes the kit's focus ring, hover and press styles to body.kru (web only).
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.add('kru');
    return () => document.body.classList.remove('kru');
  }, []);
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FFFFFF' } }} />;
}
