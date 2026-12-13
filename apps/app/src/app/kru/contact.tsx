import { View } from 'react-native';

import { KruPage } from '@/components/kru/page';
import { T } from '@/components/ui';

/**
 * Contact us (placeholder details from the design). The message form lands with PR #9's
 * POST /api/contact; until then the page lists the channels only.
 */
export default function Contact() {
  return (
    <KruPage testID="kru-contact">
      <T className="text-4xl font-bold">ติดต่อเรา</T>
      <T className="text-lg text-ink-700">มีคำถามหรือเจอปัญหา ทักมาได้เลย เราตอบภายใน 1 วันทำการ</T>
      <View className="flex-row flex-wrap gap-4">
        <View className="min-w-[260px] flex-1 gap-2 rounded-3xl bg-navy-900 p-6">
          <T className="text-sm text-honey-300">ทางที่เร็วที่สุด</T>
          <T className="text-2xl font-bold text-white">LINE @beeready</T>
          <T className="text-white">แอดไลน์แล้วพิมพ์คำถามได้เลย</T>
        </View>
        <View className="min-w-[260px] flex-1 gap-2 rounded-3xl border border-ink-900 p-6">
          <T>อีเมล hello@example.com</T>
          <T>เวลาทำการ จ.–ศ. 9:00–18:00</T>
          <T className="text-sm text-ink-500">แบบฟอร์มส่งข้อความจะมาพร้อมหน้า Contact ของเว็บไซต์ (PR #9)</T>
        </View>
      </View>
    </KruPage>
  );
}
