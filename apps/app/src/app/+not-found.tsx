import { Link } from 'expo-router';
import { View } from 'react-native';

import { T } from '@/components/ui';

export default function NotFound() {
  return (
    <View className="flex-1 items-center justify-center gap-4 bg-cream p-6">
      <T className="text-xl font-bold">ไม่พบหน้านี้</T>
      <Link href="/">
        <T className="text-base text-navy-700 underline">กลับหน้าแรก</T>
      </Link>
    </View>
  );
}
