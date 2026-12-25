import { type PaymentRow, SITE_CONFIG, bangkokDay, formatThaiDate } from '@beeready/shared';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Platform, Pressable, ScrollView, Share, View } from 'react-native';

import { ArrowLeft, BRAND_COLOR, Loading } from '@/components/bee';
import { api } from '@/lib/api';
import { useKruMe } from '@/lib/kru-hooks';
import { formatReceiptShareText } from '@/lib/native-checkout';

import { PT } from './plans';

const THAI_MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const longDate = (ms: number) => {
  const [y, m, d] = bangkokDay(ms).split('-').map(Number) as [number, number, number];
  const t = new Date(ms).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' });
  return `${d} ${THAI_MONTHS[m - 1]} ${y + 543} ${t}`;
};
const shortDate = (ms: number) => formatThaiDate(bangkokDay(ms));
const money = (n: number) => `฿${n.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Print: only the A4 sheet. */
const PRINT_CSS = '@media print{[data-noprint]{display:none!important}html,body{background:#fff!important}}';

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <View className="mb-2.5">
      <PT className="text-[13px] text-[#6A5646]">{label}</PT>
      <PT className="text-[14px] md:text-[16px]">{value}</PT>
    </View>
  );
}

const PLACEHOLDER_EMAIL = /(@[a-z0-9.-]+\.beeready\.invalid|@placeholder)$/i;

/** Receipt (approved design): A4 sheet, company details, one line, paid stamp, print / PDF. No VAT line. */
export default function ReceiptPage() {
  const me = useKruMe();
  const userId = me?.user.id;
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [row, setRow] = useState<PaymentRow | null | undefined>(undefined);

  useEffect(() => {
    if (!userId) return;
    let alive = true;
    setRow(undefined);
    api
      .billingHistory()
      .then((r) => {
        if (alive) setRow(r.rows.find((x) => x.id === id) ?? null);
      })
      .catch(() => {
        if (alive) setRow(null);
      });
    return () => {
      alive = false;
    };
  }, [id, userId]);

  if (!me || row === undefined) return <Loading />;
  const print = () => Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.print === 'function' && window.print();
  const web = Platform.OS === 'web';
  const customerName = me.profile?.fullName || me.profile?.nickname || me.user.name;
  const trimmedEmail = me.user.email?.trim() ?? '';
  const realEmail = trimmedEmail && !PLACEHOLDER_EMAIL.test(trimmedEmail) ? trimmedEmail : null;
  const share = () => {
    if (!row) return;
    Share.share({ message: formatReceiptShareText(row, customerName) }).catch(() => undefined);
  };

  return (
    <ScrollView className="flex-1 bg-[#F3EFE9]" contentContainerClassName="py-4 pb-10 md:py-10 md:pb-[60px]">
      {web ? <style>{PRINT_CSS}</style> : null}
      <View {...({ dataSet: { noprint: '' } } as object)} className="mx-3 mb-4 flex-row items-center justify-between md:mx-auto md:w-[794px]">
        <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/kru/profile'))} accessibilityRole="button" className={`${web && row !== null ? 'hidden md:flex' : 'flex'} flex-row items-center gap-2 rounded-[12px] border-[1.5px] border-cocoa-900 bg-white px-6 py-3`}>
          <ArrowLeft size={18} color="#4A2C1C" />
          <PT className="text-[15px]">กลับ</PT>
        </Pressable>
        <View className="ml-auto flex-row gap-2.5">
          {web && row ? (
            <>
              <Pressable onPress={print} testID="receipt-print" accessibilityRole="button" className="min-h-[44px] justify-center rounded-[16px] border-[1.5px] border-cocoa-900 bg-white px-[14px] md:min-h-[48px] md:px-[22px]">
                <PT className="text-[15px] font-bold md:text-[17px]">พิมพ์</PT>
              </Pressable>
              <Pressable onPress={print} testID="receipt-pdf" accessibilityRole="button" className="min-h-[44px] justify-center rounded-[16px] border-[1.5px] border-cocoa-900 bg-cocoa-900 px-[14px] md:min-h-[48px] md:px-[22px]">
                <PT className="text-[15px] font-bold text-white md:text-[17px]">ดาวน์โหลด PDF</PT>
              </Pressable>
            </>
          ) : row ? (
            <Pressable onPress={share} testID="receipt-share" accessibilityRole="button" className="min-h-[44px] justify-center rounded-[16px] border-[1.5px] border-cocoa-900 bg-cocoa-900 px-[14px]">
              <PT className="text-[15px] font-bold text-white">แชร์ใบเสร็จ</PT>
            </Pressable>
          ) : null}
        </View>
      </View>

      {row === null ? (
        <View className="mx-3 bg-white p-8 md:mx-auto md:w-[794px]">
          <PT className="text-center text-[17px]">ไม่พบใบเสร็จนี้</PT>
        </View>
      ) : (
        <View testID="receipt" className="mx-3 bg-white px-5 py-7 md:mx-auto md:w-[794px] md:px-16 md:py-14" style={{ boxShadow: '0 2px 12px rgba(0,0,0,.08)' } as object}>
          <View className="flex-row flex-wrap items-start justify-between gap-3">
            <Image source={BRAND_COLOR} accessibilityLabel="BeeReady" style={{ height: 40, width: 147 }} resizeMode="contain" />
            <View className="items-end">
              <PT className="font-head text-[18px] font-bold md:text-[22px]">ใบเสร็จรับเงิน</PT>
              <PT className="text-[15px] font-medium text-[#6A5646]">Receipt</PT>
            </View>
          </View>
          <PT className="mt-5 text-[14px] leading-[22px] text-[#5a4636]">
            {'บริษัท ฟอร์มูล่า แอล จำกัด (FORMULA L CO., LTD.)\n88 หมู่ 7 ถ.สุรินทร์-ช่องจอม ต.กังแอน อ.ปราสาท จ.สุรินทร์ 32140\nเลขประจำตัวผู้เสียภาษี 0325569001601'}
          </PT>
          <View className="mt-7 border-b border-t-[1.5px] border-b-[#EADBBE] border-t-cocoa-900 py-[18px] md:flex-row md:gap-6">
            <View className="md:flex-1">
              <Meta label="เลขที่ใบเสร็จ" value={row.receiptNo} />
              <Meta label="วันที่ชำระ" value={longDate(row.paidAt)} />
            </View>
            <View className="md:flex-1">
              <Meta label="ลูกค้า" value={customerName} />
              {realEmail ? <Meta label="อีเมล" value={realEmail} /> : null}
            </View>
          </View>
          <View className="mt-6">
            <View className="flex-row gap-2 border-b border-[#EADBBE] py-2">
              <PT className="flex-[1.2] text-[14px] text-[#6A5646]">รายการ</PT>
              <PT className="flex-[1.4] text-[14px] text-[#6A5646]">ระยะเวลา</PT>
              <PT className="flex-1 text-right text-[14px] text-[#6A5646]">จำนวนเงิน</PT>
            </View>
            <View className="flex-row gap-2 border-b border-[#EADBBE] py-3.5">
              <PT className="flex-[1.2] text-[14px] md:text-[16px]">{`แพ็กเกจ${row.plan === 'year' ? 'รายปี' : 'รายเดือน'} BeeReady`}</PT>
              <PT className="flex-[1.4] text-[14px] md:text-[16px]">{`${shortDate(row.startsAt)} – ${shortDate(row.expiresAt)}`}</PT>
              <PT className="flex-1 text-right text-[14px] md:text-[16px]">{money(row.amount)}</PT>
            </View>
          </View>
          <View className="mt-4 flex-row justify-end gap-10">
            <PT className="text-[16px] font-bold md:text-[17px]">รวมทั้งสิ้น</PT>
            <PT className="text-[16px] font-bold md:text-[17px]" testID="receipt-total">{money(row.amount)}</PT>
          </View>
          <View className="mt-7 flex-row items-center justify-between">
            <PT className="text-[14px] md:text-[16px]">{`ชำระด้วย ${row.method === 'promptpay' ? 'พร้อมเพย์' : 'บัตร'}`}</PT>
            <View className="rounded-[10px] border-[1.5px] border-[#1F7A43] px-[14px] py-1.5" style={{ transform: [{ rotate: '-4deg' }] }}>
              <PT className="font-bold text-[#1F7A43]">{row.refunded ? 'คืนเงินแล้ว' : '✓ ชำระแล้ว'}</PT>
            </View>
          </View>
          <PT className="mt-10 text-center text-[13px] text-[#6A5646]">{`ขอบคุณที่เตรียมสอบกับ ${SITE_CONFIG.name} · ติดต่อ ${SITE_CONFIG.supportEmail} · LINE ${SITE_CONFIG.lineOaHandle}`}</PT>
        </View>
      )}
    </ScrollView>
  );
}
