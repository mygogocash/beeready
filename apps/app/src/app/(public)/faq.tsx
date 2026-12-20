import { KRU_CATALOG } from '@beeready/shared';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, DarkStrip, FaqItem, InfoHero } from '@/components/bee';
import { KruPage } from '@/components/kru/page';
import { useTrialDays, withDays } from '@/lib/trial-days';

/** FAQs (design copy). Accordion with down/up arrows. PR #9 has the ก.พ. site FAQ; merge them when the site is decided. */
const FAQ = [
  ['BeeReady คืออะไร', 'เว็บเตรียมสอบครูผู้ช่วย มีบทเรียนสั้น ๆ ชุดฝึกพร้อมเฉลย และสรุปว่าควรเน้นภาคไหน วิชาไหน'],
  ['ทดลองใช้ฟรี {{DAYS}} วัน ได้อะไรบ้าง', 'ใช้ได้ทุกบทเรียนและชุดฝึกตลอด {{DAYS}} วัน'],
  ['หมด {{DAYS}} วันแล้วจะเป็นอย่างไร', 'บทเรียนและการฝึกทำโจทย์จะปิดไว้ ส่วนโปรไฟล์และประวัติการฝึกยังดูได้ แพ็กเกจแบบชำระเงินยังไม่เปิดให้บริการ เราจะแจ้งให้ทราบเมื่อพร้อม'],
  ['ต้องได้กี่เปอร์เซ็นต์ถึงจะผ่าน', `เกณฑ์ผ่านคือ ${KRU_CATALOG.passPct}% ในแต่ละภาค เราจึงแสดงเส้น ${KRU_CATALOG.passPct}% ไว้ทุกที่ที่มีคะแนน`],
  ['วันสมัครและวันสอบในปฏิทินมาจากไหน', 'ตอนนี้ยังเป็นวันที่ตัวอย่าง (ขึ้นว่า "รอประกาศ") เพราะยังไม่มีประกาศรับสมัครรอบใหม่ เมื่อมีประกาศอย่างเป็นทางการ เราจะใส่วันจริงให้ โปรดตรวจสอบกับประกาศทุกครั้ง'],
  ['ใช้บน iPad ได้ไหม', 'ได้ หน้าบทเรียนบน iPad เขียนด้วย Apple Pencil ได้ทั้งหน้า และส่งออกเป็น PDF พร้อมลายมือ'],
] as const;

export default function Faq() {
  const days = useTrialDays();
  const [open, setOpen] = useState<number | null>(0);
  return (
    <KruPage auth="public" ssr testID="kru-faq">
      <InfoHero title="คำถามที่พบบ่อย" subtitle="รวมคำถามที่ถามกันบ่อยเรื่องการใช้งานและการเตรียมสอบ" art="faq" />
      <View className="gap-5">
        {FAQ.map(([q, a], i) => (
          <FaqItem key={q} q={withDays(q, days)} a={withDays(a, days)} open={open === i} onPress={() => setOpen(open === i ? null : i)} />
        ))}
      </View>
      <DarkStrip title="ไม่เจอคำตอบที่ต้องการ?" action={<Button href="/contact" variant="honey" size="lg" label="ติดต่อเรา" />} />
    </KruPage>
  );
}
