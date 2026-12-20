import { KRU_CATALOG } from '@beeready/shared';
import { View } from 'react-native';

import { Button, Card, DarkStrip, Highlight, InfoHero, Text } from '@/components/bee';
import { KruPage } from '@/components/kru/page';
import { useTrialDays } from '@/lib/trial-days';

const POINTS = [
  ['เรียนสั้น ๆ', 'บทเรียนสั้น อ่านจบได้ในไม่กี่นาที เขียนจดบน iPad ได้เหมือนกระดาษ'],
  ['ฝึกจนมั่นใจ', 'ชุดฝึกใหม่ได้ไม่จำกัด ดูเฉลยทุกข้อหลังทำครบทั้งชุด'],
  ['รู้ว่าต้องเน้นอะไร', `ดูคะแนนเทียบเกณฑ์ ${KRU_CATALOG.passPct}% ทุกภาค แล้วเลือกฝึกตรงจุดที่ยังอ่อน`],
] as const;

/** About us (placeholder copy from the design). */
export default function About() {
  const trialDays = useTrialDays();
  return (
    <KruPage auth="public" testID="kru-about">
      <InfoHero title="เกี่ยวกับ BeeReady" subtitle="เราอยากให้การเตรียมสอบครูผู้ช่วยง่ายขึ้น เรียนทีละนิด ฝึกให้สม่ำเสมอ และรู้ว่าต้องเน้นตรงไหน" art="about" />
      <View className="flex-col gap-6 md:flex-row md:gap-8">
        {POINTS.map(([title, text], i) => (
          <Card key={title} tone={i === 1 ? 'honey' : 'white'} size="card" className="gap-3 md:flex-1">
            <Highlight size="h4" tone={i === 1 ? 'white' : 'honey'}>
              {title}
            </Highlight>
            <Text variant="lead">{text}</Text>
          </Card>
        ))}
      </View>
      <DarkStrip title="พร้อมเริ่มเตรียมสอบแล้วหรือยัง" action={<Button href="/kru/register" variant="honey" size="lg" label={`สมัครเพื่อทดลองใช้ฟรี ${trialDays} วัน`} />} />
    </KruPage>
  );
}
