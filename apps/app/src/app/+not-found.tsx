import { Link } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { T } from '@/components/ui';

function isKruHome(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.pathname.startsWith('/kru') ||
    window.location.hostname === 'beeready.ing' ||
    window.location.hostname === 'beeready.formulal.cc'
  );
}

export default function NotFound() {
  const [home, setHome] = useState<'/' | '/kru'>('/');
  useEffect(() => {
    if (isKruHome()) setHome('/kru');
  }, []);
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-cream p-6">
      <T className="text-xl font-bold">ไม่พบหน้านี้</T>
      <Link href={home}>
        <T className="text-base text-navy-700 underline">กลับหน้าแรก</T>
      </Link>
    </View>
  );
}
