import { View } from 'react-native';

import { AccordionItem } from '@/components/accordion';
import { JsonLd } from '@/components/json-ld';
import { MascotSay } from '@/components/mascot-say';
import { LinkButton, TextLink } from '@/components/site/link-button';
import { H } from '@/components/site/heading';
import { PageColumn } from '@/components/site/page-column';
import { T } from '@/components/ui';
import { FAQ, faqJsonLd } from '@/lib/faq';
import { pageMetadata } from '@/lib/metadata';
import { PUBLIC_PAGES } from '@/lib/site';

/** Static <head> tags (title, description, canonical, social cards), written at export time. */
export const generateMetadata = () => pageMetadata(PUBLIC_PAGES.faq);

/** /faq: short questions and answers in an accordion, with FAQPage structured data. */
export default function FaqPage() {
  return (
    <PageColumn width="text" testID="faq-page">
      <JsonLd data={faqJsonLd()} />
      <View className="gap-6 pb-6 pt-8 md:pt-12">
        <View className="gap-2">
          <H level={1} className="text-3xl font-bold text-navy-900">
            คำถามที่พบบ่อย
          </H>
          <T className="text-ink-700">เรื่องที่คนถามบ่อยเกี่ยวกับ BeeReady การเก็บข้อมูล และข้อสอบ ก.พ. ภาค ก</T>
        </View>
        <View className="gap-3">
          {FAQ.map((item) => (
            <AccordionItem key={item.id} title={item.question} testID={`faq-${item.id}`}>
              <View className="gap-2">
                <T className="text-ink-700">{item.answer}</T>
                {item.link ? (
                  <T className="text-sm">
                    <TextLink href={item.link.href}>{item.link.label}</TextLink>
                  </T>
                ) : null}
              </View>
            </AccordionItem>
          ))}
        </View>
        <View className="gap-4 rounded-3xl border border-ink-100 bg-white p-5">
          <MascotSay mood="think" size={64}>
            <T className="font-bold text-navy-900">ไม่เจอคำตอบที่หา? ส่งข้อความถึงทีมงานได้เลย</T>
          </MascotSay>
          <LinkButton testID="faq-contact" href="/contact" label="ติดต่อเรา" variant="ghost" className="self-start" />
        </View>
      </View>
    </PageColumn>
  );
}
