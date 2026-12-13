import { Link } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { KruPage } from '@/components/kru/page';
import { T } from '@/components/ui';

/** FAQs (design copy). Accordion with down/up arrows. PR #9 has the ก.พ. site FAQ; merge them when the site is decided. */
const FAQ = [
  ['BeeReady คืออะไร', 'เว็บเตรียมสอบครูผู้ช่วย มีบทเรียนสั้น ๆ ชุดฝึกพร้อมเฉลย และสรุปว่าควรเน้นภาคไหน วิชาไหน'],
  ['ทดลองใช้ฟรี 7 วัน ได้อะไรบ้าง', 'ใช้ได้ทุกบทเรียนและชุดฝึกตลอด 7 วัน'],
  ['หมด 7 วันแล้วจะเป็นอย่างไร', 'เลือกแพ็กเกจเพื่อใช้ต่อได้จากหน้าโปรไฟล์ (รายละเอียดแพ็กเกจจะประกาศภายหลัง)'],
  ['ต้องได้กี่เปอร์เซ็นต์ถึงจะผ่าน', 'เกณฑ์ผ่านคือ 60% ในแต่ละภาค เราจึงแสดงเส้น 60% ไว้ทุกที่ที่มีคะแนน'],
  ['วันสมัครและวันสอบในปฏิทินมาจากไหน', 'มาจากประกาศรับสมัครที่เป็นทางการ และจะอัปเดตเมื่อมีประกาศใหม่'],
  ['ใช้บน iPad ได้ไหม', 'ได้ หน้าบทเรียนบน iPad เขียนด้วย Apple Pencil ได้ทั้งหน้า และส่งออกเป็น PDF พร้อมลายมือ'],
] as const;

export default function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <KruPage testID="kru-faq">
      <View className="flex-row flex-wrap items-end justify-between gap-2">
        <T className="text-4xl font-bold">คำถามที่พบบ่อย</T>
        <Link href="/kru/contact">
          <T className="underline">ไม่เจอคำตอบที่ต้องการ? ติดต่อเรา</T>
        </Link>
      </View>
      <View className="gap-3">
        {FAQ.map(([q, a], i) => (
          <Pressable key={q} accessibilityRole="button" accessibilityState={{ expanded: open === i }} onPress={() => setOpen(open === i ? null : i)} className="gap-2 rounded-3xl border border-ink-900 p-5">
            <View className="flex-row justify-between gap-2">
              <T className="flex-1 text-lg font-bold">{q}</T>
              <T>{open === i ? '▲' : '▼'}</T>
            </View>
            {open === i ? <T>{a}</T> : null}
          </Pressable>
        ))}
      </View>
    </KruPage>
  );
}
