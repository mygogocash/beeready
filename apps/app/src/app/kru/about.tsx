import { Link } from 'expo-router';
import { View } from 'react-native';

import { KruPage } from '@/components/kru/page';
import { T } from '@/components/ui';

const POINTS = [
  ['เรียนสั้น ๆ', 'บทเรียนสั้น อ่านจบได้ในไม่กี่นาที เขียนจดบน iPad ได้เหมือนกระดาษ'],
  ['ฝึกจนมั่นใจ', 'ชุดฝึกใหม่ได้ไม่จำกัด ดูเฉลยทุกข้อหลังทำครบทั้งชุด'],
  ['รู้ว่าต้องเน้นอะไร', 'ดูคะแนนเทียบเกณฑ์ 60% ทุกภาค แล้วเลือกฝึกตรงจุดที่ยังอ่อน'],
] as const;

/** About us (placeholder copy from the design). */
export default function About() {
  return (
    <KruPage testID="kru-about">
      <T className="text-4xl font-bold">เกี่ยวกับ BeeReady</T>
      <T className="text-lg text-ink-700">เราอยากให้การเตรียมสอบครูผู้ช่วยง่ายขึ้น เรียนทีละนิด ฝึกให้สม่ำเสมอ และรู้ว่าต้องเน้นตรงไหน</T>
      <View className="flex-row flex-wrap gap-4">
        {POINTS.map(([title, text]) => (
          <View key={title} className="min-w-[240px] flex-1 gap-2 rounded-3xl border border-ink-900 p-6">
            <T className="text-xl font-bold">{title}</T>
            <T>{text}</T>
          </View>
        ))}
      </View>
      <View className="items-center gap-3 rounded-[40px] bg-navy-900 p-8">
        <T className="text-2xl font-bold text-white">พร้อมเริ่มเตรียมสอบแล้วหรือยัง</T>
        <Link href="/kru/register" className="rounded-2xl bg-honey-300 px-5 py-3">
          <T className="font-bold">สมัครเพื่อทดลองใช้ฟรี 7 วัน</T>
        </Link>
      </View>
    </KruPage>
  );
}
