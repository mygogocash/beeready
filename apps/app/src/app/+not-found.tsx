import { SITE_CONFIG } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { Button, Sticker, SupportLink, Text } from '@/components/bee';
import { KruPage } from '@/components/kru/page';
import { useKruFonts } from '@/lib/fonts';

function isKruHome(): boolean {
  if (Platform.OS !== 'web') return true;
  if (typeof window === 'undefined' || !window.location) return false;
  return window.location.pathname?.startsWith('/kru') || window.location.hostname === SITE_CONFIG.prodHost;
}

export default function NotFound() {
  // Outside the /kru layout, which loads them for its own pages.
  useKruFonts();
  const [home, setHome] = useState<'/' | '/kru'>('/');
  useEffect(() => {
    if (isKruHome()) setHome('/kru');
  }, []);
  return (
    <KruPage auth="public" testID="not-found">
      {Platform.OS === 'web' ? (
        <>
          <title>ไม่พบหน้านี้ · BeeReady</title>
          <meta name="robots" content="noindex" />
        </>
      ) : null}
      <View className="w-full max-w-[520px] items-center gap-3 self-center py-10 md:py-16">
        <Sticker name="bee-thinking" size={160} />
        <Text variant="h2" className="text-center">
          ไม่พบหน้านี้
        </Text>
        <Text className="text-center">ลิงก์อาจเก่าหรือพิมพ์ผิด</Text>
        <View className="mb-3 mt-3 w-full max-w-[320px]">
          <Button block size="lg" label="กลับหน้าแรก" href={home} testID="not-found-home" />
        </View>
        <SupportLink lead="หาหน้าที่ต้องการไม่เจอ?" />
      </View>
    </KruPage>
  );
}
