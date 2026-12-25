import { DEFAULT_PRICING, KRU_CATALOG, SITE_CONFIG, type Pricing } from '@beeready/shared';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Button, DarkStrip, FaqItem, InfoHero } from '@/components/bee';
import { api } from '@/lib/api';
import { openLineOa } from '@/lib/support';
import { KruPage } from '@/components/kru/page';
import { useTrialDays, withDays } from '@/lib/trial-days';

/** FAQs (design copy). Accordion with down/up arrows. PR #9 has the ก.พ. site FAQ; merge them when the site is decided. */
const FAQ = [
  ['BeeReady คืออะไร', 'เว็บเตรียมสอบครูผู้ช่วย มีบทเรียนสั้น ๆ ชุดฝึกพร้อมเฉลย และสรุปว่าควรเน้นภาคไหน วิชาไหน'],
  ['ทดลองใช้ฟรี {{DAYS}} วัน ได้อะไรบ้าง', 'ใช้บทเรียนและชุดฝึก ภาค ก ได้ครบตลอด {{DAYS}} วัน ส่วน ภาค ข เปิดให้ฝึกกับแพ็กเกจแบบชำระเงิน'],
  ['หมด {{DAYS}} วันแล้วจะเป็นอย่างไร', 'บทเรียนและการฝึกทำโจทย์จะปิดไว้ ส่วนโปรไฟล์และประวัติการฝึกยังดูได้ ซื้อแพ็กเกจเมื่อไหร่ก็กลับมาใช้ต่อได้ทันที'],
  ['แพ็กเกจราคาเท่าไหร่ จ่ายอย่างไร', '{{PRICE}} จ่ายครั้งเดียว ไม่ตัดเงินอัตโนมัติ ชำระด้วยบัตรหรือพร้อมเพย์ (สแกน QR แล้วอัปโหลดสลิป ระบบตรวจให้ ถ้าไม่ผ่านทักไลน์ {{LINE}} ได้เลย) ใบเสร็จดูได้ในหน้าโปรไฟล์'],
  ['ต้องได้กี่เปอร์เซ็นต์ถึงจะผ่าน', `เกณฑ์ผ่านคือ ${KRU_CATALOG.passPct}% ในแต่ละภาค เราจึงแสดงเส้น ${KRU_CATALOG.passPct}% ไว้ทุกที่ที่มีคะแนน`],
  ['วันสมัครและวันสอบในปฏิทินมาจากไหน', 'ปฏิทินในแอปใส่วันสมัครและวันสอบตามประกาศล่าสุดให้ล่วงหน้า ถ้าวันไหนยังขึ้นว่า "รอประกาศ" แปลว่ายังไม่มีประกาศอย่างเป็นทางการ เราจะอัปเดตให้เมื่อมีประกาศ โปรดตรวจสอบกับประกาศของหน่วยงานทุกครั้ง'],
  ['ใช้บน iPad ได้ไหม', 'ได้ หน้าบทเรียนบน iPad เขียนด้วย Apple Pencil ได้ทั้งหน้า และส่งออกเป็น PDF พร้อมลายมือ'],
] as const;

export default function Faq() {
  const days = useTrialDays();
  const [pricing, setPricing] = useState<Pricing>(DEFAULT_PRICING);
  useEffect(() => {
    let alive = true;
    api.publicConfig().then((c) => alive && setPricing(c.pricing)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const fill = (t: string) => withDays(t, days).replaceAll('{{PRICE}}', `รายเดือน ${pricing.month} บาท หรือรายปี ${pricing.year} บาท (ราคาเต็ม ${pricing.yearList} บาท)`).replaceAll('{{LINE}}', SITE_CONFIG.lineOaHandle);
  const [open, setOpen] = useState<number | null>(0);
  return (
    <KruPage auth="public" ssr testID="kru-faq">
      <InfoHero title="คำถามที่พบบ่อย" subtitle="รวมคำถามที่ถามกันบ่อยเรื่องการใช้งานและการเตรียมสอบ" art="faq" />
      <View className="gap-5">
        {FAQ.map(([q, a], i) => (
          <FaqItem key={q} q={withDays(q, days)} a={fill(a)} open={open === i} onPress={() => setOpen(open === i ? null : i)} />
        ))}
      </View>
      <DarkStrip title="ไม่เจอคำตอบที่ต้องการ?" action={
          <View className="flex-row flex-wrap gap-3">
            <Button onPress={() => openLineOa()} variant="honey" size="lg" label="ทักไลน์ทีมงาน" testID="faq-line" />
            <Button href="/contact" variant="light" size="lg" label="ช่องทางอื่น" />
          </View>
        } />
    </KruPage>
  );
}
