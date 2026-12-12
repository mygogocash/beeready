import { Link } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Bee } from '../mascot';
import { T } from '../ui';

const LINKS = [
  { href: '/faq', label: 'คำถามที่พบบ่อย', testID: 'footer-faq' },
  { href: '/contact', label: 'ช่วยเหลือและติดต่อเรา', testID: 'footer-contact' },
  { href: '/privacy', label: 'นโยบายความเป็นส่วนตัว', testID: 'footer-privacy' },
  { href: '/terms', label: 'ข้อกำหนดการใช้งาน', testID: 'footer-terms' },
] as const;

/**
 * Footer of the public pages (landing, FAQ, contact, and the privacy and terms pages): the site
 * links and the "not an official OCSC site" note.
 */
export function SiteFooter() {
  return (
    <View role="contentinfo" testID="site-footer" className="mt-10 bg-navy-900">
      <View className="mx-auto w-full max-w-[1100px] gap-6 px-4 py-8 md:flex-row md:items-start md:justify-between">
        <View className="gap-2 md:max-w-[420px]">
          <View className="flex-row items-center gap-2">
            <Bee mood="happy" size={32} />
            <T className="text-lg font-bold text-white">BeeReady</T>
          </View>
          <T className="text-sm text-navy-100">ฝึกสอบ ก.พ. ภาค ก ฟรี ทีละนิดทุกวัน</T>
          <T className="text-xs text-navy-200">
            BeeReady ไม่ใช่เว็บไซต์ของสำนักงาน ก.พ. ข้อสอบทุกข้อเป็นข้อสอบตัวอย่างที่เขียนขึ้นใหม่ ไม่ใช่ข้อสอบจริง
          </T>
        </View>
        <View role="navigation" aria-label="ลิงก์ท้ายเว็บ" className="gap-1">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} asChild>
              <Pressable testID={l.testID} className="self-start rounded-lg py-1.5 hover:opacity-80">
                <T className="text-sm text-white underline">{l.label}</T>
              </Pressable>
            </Link>
          ))}
        </View>
      </View>
    </View>
  );
}
