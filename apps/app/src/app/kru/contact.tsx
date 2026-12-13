import { View } from 'react-native';

import { Card, Highlight, InfoHero, Text } from '@/components/bee';
import { LEGAL_CONTACT } from '@/components/kru/legal';
import { KruPage } from '@/components/kru/page';

/**
 * Contact us (placeholder details from the design). The message form lands with PR #9's
 * POST /api/contact; until then the page lists the channels only.
 */
export default function Contact() {
  return (
    <KruPage auth="public" testID="kru-contact">
      <InfoHero title="ติดต่อเรา" subtitle="มีคำถามหรือเจอปัญหา ทักมาได้เลย เราตอบภายใน 1 วันทำการ" art="contact" />
      <View className="flex-col gap-6 md:flex-row md:gap-8">
        <Card tone="honey" size="card" className="gap-3 md:flex-1">
          <Highlight size="small" tone="white">
            ทางที่เร็วที่สุด
          </Highlight>
          <Text variant="h2">LINE {LEGAL_CONTACT.line}</Text>
          <Text>แอดไลน์แล้วพิมพ์คำถามได้เลย</Text>
        </Card>
        <Card tone="white" size="card" className="gap-3 md:flex-1">
          <Highlight size="small">ช่องทางอื่น</Highlight>
          <Text variant="lead">อีเมล {LEGAL_CONTACT.email}</Text>
          <Text variant="lead">เวลาทำการ จ.–ศ. 9:00–18:00</Text>
          <Text variant="small" tone="muted">
            แบบฟอร์มส่งข้อความจะมาพร้อมหน้า Contact ของเว็บไซต์ (PR #9)
          </Text>
        </Card>
      </View>
    </KruPage>
  );
}
