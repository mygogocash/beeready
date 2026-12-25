import { NOTICE_ART, type Notice, bangkokDay, isSafeInternalPath, noticeGroup } from '@beeready/shared';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { BackButton, Button, Card, EmptyState, ErrorState, Highlight, Loading, Sticker, type StickerName, Text, TextLink } from '@/components/bee';
import { ArrowRight, Icon } from '@/components/bee/icons';
import { KruPage } from '@/components/kru/page';
import { showTabBar } from '@/components/kru/tab-bar';
import { useKruMe } from '@/lib/kru-hooks';
import { readNotices, refreshNotices, useNotices } from '@/lib/kru-notices';

/**
 * การแจ้งเตือน (L, 2026-12-21, canvas "3 แจ้งเตือน"): the learner's inbox, newest first, grouped by
 * day (วันนี้ · date, เมื่อวาน, date). New ones sit on cream with a honey dot. A tap marks it read
 * and opens the page it is about. The gear opens the settings. On the website the page has a
 * "กลับหน้าแรก" button; the phone app and the LINE mini app have the tab bar instead.
 */
export default function NotificationsPage() {
  const me = useKruMe();
  const userId = me?.user.id;
  const inbox = useNotices(userId);
  const [tabs, setTabs] = useState(false);
  useEffect(() => setTabs(showTabBar()), []);
  useFocusEffect(
    useCallback(() => {
      if (userId) void refreshNotices(true, userId);
    }, [userId]),
  );
  const today = bangkokDay(Date.now());
  const groups: [string, Notice[]][] = [];
  for (const n of inbox.items ?? []) {
    const label = noticeGroup(bangkokDay(n.createdAt), today);
    const g = groups.find(([l]) => l === label);
    if (g) g[1].push(n);
    else groups.push([label, [n]]);
  }
  const open = (n: Notice) => {
    if (!n.readAt) void readNotices([n.id], userId);
    if (isSafeInternalPath(n.href)) router.push(n.href as never);
  };

  return (
    <KruPage testID="kru-notifications">
      {tabs ? null : <BackButton href="/kru" label="กลับหน้าแรก" />}
      <View className="gap-3">
        <View className="flex-row items-center justify-between gap-3">
          <Text variant="h1">การแจ้งเตือน</Text>
          <Pressable
            testID="notice-settings"
            accessibilityRole="link"
            accessibilityLabel="ตั้งค่าการแจ้งเตือน"
            onPress={() => router.push('/kru/notification-settings')}
            className="h-11 w-11 items-center justify-center rounded-full border-[1.5px] border-cocoa-900 bg-white active:bg-hive-200"
          >
            <Icon name="settings" size={20} color="#2B1A10" />
          </Pressable>
        </View>
        {inbox.unread > 0 ? (
          <View className="flex-row items-center justify-between gap-3">
            <Highlight size="small">{`ใหม่ ${inbox.unread}`}</Highlight>
            <TextLink label="อ่านแล้วทั้งหมด" onPress={() => void readNotices(undefined, userId)} testID="notice-read-all" />
          </View>
        ) : null}
      </View>

      {inbox.items === null && !inbox.error ? <Loading /> : null}
      {inbox.items === null && inbox.error ? <ErrorState message="โหลดการแจ้งเตือนไม่สำเร็จ" onRetry={() => userId && void refreshNotices(true, userId)} /> : null}
      {inbox.items && inbox.items.length === 0 ? (
        <EmptyState
          testID="notices-empty"
          art={<Sticker name="bee-sleepy" size={140} />}
          title="ยังไม่มีการแจ้งเตือน"
          description="ถึงเวลาเรียน ใกล้วันสมัครสอบ หรือสลิปตรวจเสร็จ จะมาบอกตรงนี้นะ"
          action={<Button href="/kru/notification-settings" variant="outline" label="ตั้งค่าการแจ้งเตือน" />}
        />
      ) : null}

      {groups.map(([label, items]) => (
        <View key={label} className="gap-2">
          <Text variant="small" weight="bold" tone="muted">
            {label}
          </Text>
          <Card tone="white" size="box" padded={false} className="overflow-hidden">
            {items.map((n, i) => (
              <NoticeRow key={n.id} n={n} first={i === 0} onPress={() => open(n)} />
            ))}
          </Card>
        </View>
      ))}
    </KruPage>
  );
}

function hhmm(ms: number): string {
  const d = new Date(ms + 7 * 3_600_000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function NoticeRow({ n, first, onPress }: { n: Notice; first: boolean; onPress: () => void }) {
  const art = (n.art ?? NOTICE_ART[n.kind]) as StickerName;
  const unread = !n.readAt;
  const hasSafeHref = isSafeInternalPath(n.href);
  return (
    <Pressable
      testID={`notice-${n.id}`}
      accessibilityRole={hasSafeHref ? 'link' : 'button'}
      accessibilityLabel={`${unread ? 'ใหม่ ' : ''}${n.title} ${n.body}`}
      onPress={onPress}
      className={`flex-row items-start gap-3 px-4 py-3.5 active:bg-hive-200 ${first ? '' : 'border-t border-[#EADFD3]'} ${unread ? 'bg-hive-50' : 'bg-white'}`}
    >
      <View className="h-12 w-12 items-center justify-center rounded-[14px] bg-hive-200">
        <Sticker name={art} size={40} />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text variant="body" weight="bold">
          {n.title}
        </Text>
        <Text variant="small" className="text-[#5B4636]">
          {n.body}
        </Text>
        {n.go && hasSafeHref ? (
          <View className="mt-1 flex-row items-center gap-1">
            <Text variant="small" weight="bold">
              {n.go}
            </Text>
            <ArrowRight size={14} color="#2B1A10" />
          </View>
        ) : null}
      </View>
      <View className="items-end gap-2">
        <Text variant="caption" tone="muted">
          {hhmm(n.createdAt)}
        </Text>
        {unread ? <View testID="notice-unread-dot" className="h-2.5 w-2.5 rounded-full border-[1.5px] border-cocoa-900 bg-hive-500" /> : null}
      </View>
    </Pressable>
  );
}
