import { SITE_CONFIG } from '@beeready/shared';
import { Link } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { SupportLink } from '@/components/bee';
import { T } from '@/components/ui';

function isKruHome(): boolean {
  if (Platform.OS !== 'web') return true;
  if (typeof window === 'undefined' || !window.location) return false;
  return (
    window.location.pathname?.startsWith('/kru') ||
    window.location.hostname === SITE_CONFIG.prodHost
  );
}

export default function NotFound() {
  const [home, setHome] = useState<'/' | '/kru'>('/');
  useEffect(() => {
    if (isKruHome()) setHome('/kru');
  }, []);
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-cream p-6">
      {Platform.OS === 'web' ? (
        <>
          <title>ไม่พบหน้านี้ · BeeReady</title>
          <meta name="robots" content="noindex" />
        </>
      ) : null}
      <T className="text-xl font-bold">ไม่พบหน้านี้</T>
      <Link href={home}>
        <T className="text-base text-navy-700 underline">กลับหน้าแรก</T>
      </Link>
      <SupportLink lead="หาหน้าที่ต้องการไม่เจอ?" />
    </View>
  );
}
