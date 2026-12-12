import { Link } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { ContactForm } from '@/components/site/contact-form';
import { TextLink } from '@/components/site/link-button';
import { H } from '@/components/site/heading';
import { PageColumn } from '@/components/site/page-column';
import { T } from '@/components/ui';
import { pageMetadata } from '@/lib/metadata';
import { PUBLIC_PAGES, SUPPORT, lineOaUrl } from '@/lib/site';

/** Static <head> tags (title, description, canonical, social cards), written at export time. */
export const generateMetadata = () => pageMetadata(PUBLIC_PAGES.contact);

/**
 * /contact: how to get help (FAQ, the in-lesson report flag, the form), the support channels, and
 * the contact form (POST /api/contact). The email address and the LINE Official Account are
 * placeholders in src/lib/site.ts (SUPPORT) until the owner fills them in.
 */
export default function ContactPage() {
  return (
    <PageColumn width="text" testID="contact-page">
      <View className="gap-8 pb-6 pt-8 md:pt-12">
        <View className="gap-2">
          <H level={1} className="text-3xl font-bold text-navy-900">
            ช่วยเหลือและติดต่อเรา
          </H>
          <T className="text-ink-700">มีปัญหาการใช้งาน เจอข้อสอบผิด หรืออยากแนะนำอะไร บอกเราได้ตามช่องทางด้านล่าง</T>
        </View>

        <View className="gap-3">
          <H level={2} className="text-xl font-bold text-navy-900">
            ขอความช่วยเหลือ
          </H>
          <HelpRow icon="info" title="ดูคำถามที่พบบ่อยก่อน" href="/faq" testID="help-faq">
            คำตอบเรื่องการใช้งาน การเก็บความคืบหน้า การลบข้อมูล และข้อสอบ ก.พ. ภาค ก
          </HelpRow>
          <HelpRow icon="flag" title="เจอข้อสอบผิด แจ้งจากในบทเรียนได้เลย" testID="help-report">
            ระหว่างฝึก กดรูปธง (แจ้งปัญหาข้อนี้) ที่ข้อนั้น แล้วเลือกเหตุผล ทีมงานจะรู้ทันทีว่าเป็นข้อไหน
          </HelpRow>
          <HelpRow icon="copy" title="ส่งข้อความถึงทีมงาน" testID="help-form">
            กรอกแบบฟอร์มด้านล่าง ทีมงานจะตอบกลับทางอีเมลที่คุณให้ไว้
          </HelpRow>
        </View>

        <View className="gap-3">
          <H level={2} className="text-xl font-bold text-navy-900">
            ช่องทางติดต่อ
          </H>
          <View className="gap-3 md:flex-row">
            <Channel testID="contact-channel-email" label="อีเมล" value={SUPPORT.email} href={SUPPORT.email ? `mailto:${SUPPORT.email}` : null} />
            <Channel
              testID="contact-channel-line"
              label="LINE Official Account"
              value={SUPPORT.lineOaId}
              href={SUPPORT.lineOaId ? lineOaUrl(SUPPORT.lineOaId) : null}
            />
          </View>
        </View>

        <View className="gap-3">
          <H level={2} className="text-xl font-bold text-navy-900">
            ส่งข้อความถึงเรา
          </H>
          <ContactForm />
        </View>
      </View>
    </PageColumn>
  );
}

function HelpRow({ icon, title, href, testID, children }: { icon: IconName; title: string; href?: string; testID: string; children: ReactNode }) {
  const body = (
    <View className="flex-1 gap-1">
      <T className="font-bold text-navy-900">{title}</T>
      <T className="text-sm text-ink-700">{children}</T>
    </View>
  );
  const box = 'flex-row items-start gap-4 rounded-3xl border border-ink-100 bg-white p-4';
  const badge = (
    <View className="h-11 w-11 items-center justify-center rounded-2xl bg-honey-50">
      <Icon name={icon} size={22} color="#B37F00" />
    </View>
  );
  if (!href) {
    return (
      <View testID={testID} className={box}>
        {badge}
        {body}
      </View>
    );
  }
  return (
    <Link href={href} asChild>
      <Pressable testID={testID} className={`${box} hover:border-honey-300`}>
        {badge}
        {body}
        <View className="self-center">
          <Icon name="chevron-right" size={20} color="#33447A" />
        </View>
      </Pressable>
    </Link>
  );
}

function Channel({ label, value, href, testID }: { label: string; value: string | null; href: string | null; testID: string }) {
  return (
    <View testID={testID} className="gap-1 rounded-3xl border border-ink-100 bg-white p-4 md:flex-1">
      <T className="text-sm text-ink-500">{label}</T>
      {value && href ? (
        <T className="text-lg">
          <TextLink href={href}>{value}</TextLink>
        </T>
      ) : (
        <T className="text-lg font-bold text-ink-500">เร็ว ๆ นี้</T>
      )}
    </View>
  );
}
