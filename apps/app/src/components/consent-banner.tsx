import { Link } from 'expo-router';
import { View } from 'react-native';

import { setConsent, useConsent } from '@/lib/consent';

import { Icon } from './icons';
import { Button, T } from './ui';

/**
 * PDPA consent, first visit: a light strip at the bottom of onboarding and above the tab bar. It
 * sits in the layout (never over the screen), so the onboarding button stays tappable, and
 * nothing is tracked by PostHog until "ยอมรับทั้งหมด". The choice can be changed in ฉัน →
 * ความเป็นส่วนตัว.
 *
 * The static HTML always has it; with a stored choice, the pre-paint script marks <html> and the
 * CSS in +html.tsx hides `#consent-banner` before first paint.
 */
export function ConsentBanner() {
  const consent = useConsent();
  if (consent) return null;
  return (
    <View
      nativeID="consent-banner"
      testID="consent-banner"
      role="region"
      aria-label="การใช้ข้อมูลเพื่อปรับปรุงแอป"
      className="border-t border-ink-100 bg-white"
    >
      <View className="mx-auto w-full max-w-[600px] gap-3 px-4 py-3">
        <View className="flex-row items-start gap-2.5">
          <View className="mt-0.5 h-8 w-8 items-center justify-center rounded-full bg-honey-100">
            <Icon name="info" size={18} color="#7A5600" />
          </View>
          <T className="flex-1 text-sm text-ink-700">
            เราใช้คุกกี้ที่จำเป็นเพื่อให้แอปทำงาน และขออนุญาตเก็บข้อมูลการใช้งาน (ไม่มีชื่อหรืออีเมล) เพื่อปรับปรุงแอป{' '}
            <Link href="/privacy" testID="consent-privacy-link" className="font-bold text-navy-700 underline">
              นโยบายความเป็นส่วนตัว
            </Link>
          </T>
        </View>
        <View className="flex-row gap-2">
          <Button
            testID="consent-essential"
            variant="ghost"
            className="flex-1 px-2"
            label="เฉพาะที่จำเป็น"
            onPress={() => setConsent('essential')}
          />
          <Button testID="consent-accept" className="flex-1 px-2" label="ยอมรับทั้งหมด" onPress={() => setConsent('all')} />
        </View>
      </View>
    </View>
  );
}
