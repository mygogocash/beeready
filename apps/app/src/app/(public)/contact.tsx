import { SITE_CONFIG } from '@beeready/shared';
import { View } from 'react-native';

import { Button, Card, Highlight, InfoHero, Text, TextLink } from '@/components/bee';
import { LEGAL_CONTACT } from '@/components/kru/legal';
import { KruPage } from '@/components/kru/page';
import { openLineOa, openSupportEmail } from '@/lib/support';

/**
 * Contact us: LINE OA first (fastest), then email. Both open on tap; there is no message form.
 */
export default function Contact() {
  return (
    <KruPage auth="public" ssr testID="kru-contact">
      <InfoHero title="ติดต่อเรา" subtitle="มีคำถามหรือเจอปัญหา ทักมาได้เลย เราตอบภายใน 1 วันทำการ" art="contact" />
      <View className="flex-col gap-6 md:flex-row md:gap-8">
        <Card tone="honey" size="card" className="gap-3 md:flex-1">
          <Highlight size="small" tone="white">
            ทางที่เร็วที่สุด
          </Highlight>
          <Text variant="h2">LINE {LEGAL_CONTACT.line}</Text>
          <Text>แอดไลน์แล้วพิมพ์คำถามได้เลย</Text>
          <View className="mt-1 flex-row">
            <Button label="เปิด LINE ทักทีมงาน" onPress={() => openLineOa()} testID="contact-line" />
          </View>
        </Card>
        <Card tone="white" size="card" className="gap-3 md:flex-1">
          <Highlight size="small">ช่องทางอื่น</Highlight>
          <View className="flex-row flex-wrap items-center gap-x-2">
            <Text variant="lead">อีเมล</Text>
            <TextLink label={LEGAL_CONTACT.email} onPress={openSupportEmail} size="body" testID="contact-email" />
          </View>
          <Text variant="lead">เวลาทำการ จ.–ศ. 9:00–17:00</Text>
        </Card>
      </View>
      <View testID="contact-company" className="gap-0.5 px-2">
        <Text variant="small" tone="muted">
          {SITE_CONFIG.companyNameTh}
        </Text>
        <Text variant="small" tone="muted">
          {SITE_CONFIG.companyAddress}
        </Text>
      </View>
    </KruPage>
  );
}
