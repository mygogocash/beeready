import { Stack } from 'expo-router';

import { useKruFonts } from '@/lib/fonts';

/**
 * The ครูผู้ช่วย app (the approved designs, final style). Each page draws its own header and footer
 * (KruPage). Loads Space Grotesk + Sarabun; on web text paints with the fallback, then swaps.
 */
export default function KruLayout() {
  useKruFonts();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#FFFFFF' } }} />;
}
