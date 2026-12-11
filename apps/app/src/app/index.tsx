import type { MeResponse } from '@beeready/shared';
import { Image } from 'react-native';
import { Link } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Card, T } from '@/components/ui';
import { authClient } from '@/lib/auth-client';
import { getApiOrigin } from '@/lib/config';
import { bootUrl, liffReadyAt, liffStartedAt } from '@/lib/liff';
import { signInWithRedirect } from '@/lib/sign-in';
import { useLiffStatus } from '@/lib/use-liff';
import { useLineSession } from '@/lib/use-line-session';

export default function Home() {
  const session = useLineSession();
  const liff = useLiffStatus();
  const [redirecting, setRedirecting] = useState(false);

  return (
    <SafeAreaView className="flex-1 bg-honey-50">
      <ScrollView contentContainerClassName="mx-auto w-full max-w-xl gap-4 p-5">
        <View className="gap-1 pt-4">
          <T className="text-3xl font-bold">BeeReady 🐝</T>
          <T className="text-base text-ink-700">เตรียมสอบ ก.พ. ภาค ก ทุกวัน วันละนิด</T>
        </View>

        <Card className="gap-4">
          {session.kind === 'loading' ? (
            <View className="flex-row items-center gap-3">
              <ActivityIndicator color="#E0A200" />
              <T className="text-ink-700">กำลังตรวจสอบการเข้าสู่ระบบ… ({session.detail})</T>
            </View>
          ) : null}

          {session.kind === 'signed-in' ? (
            <View className="flex-row items-center gap-3">
              {session.image ? (
                <Image source={{ uri: session.image }} className="h-12 w-12 rounded-full bg-honey-100" />
              ) : (
                <View className="h-12 w-12 rounded-full bg-honey-100" />
              )}
              <View className="flex-1">
                <T className="text-sm text-ink-500">เข้าสู่ระบบด้วย LINE แล้ว</T>
                <T className="text-lg font-bold" testID="display-name">
                  สวัสดี, {session.name}
                </T>
              </View>
            </View>
          ) : null}

          {session.kind === 'signed-out' ? (
            <View className="gap-3">
              <T className="text-ink-700">เข้าสู่ระบบเพื่อบันทึกผลการฝึกของคุณ</T>
              <Button
                variant="line"
                label="เข้าสู่ระบบด้วย LINE"
                busy={redirecting}
                onPress={() => {
                  setRedirecting(true);
                  signInWithRedirect('/').catch(() => setRedirecting(false));
                }}
              />
            </View>
          ) : null}

          {session.kind === 'error' ? (
            <View className="gap-2">
              <T className="font-bold text-red-700">เข้าสู่ระบบไม่สำเร็จ</T>
              <T className="text-xs text-ink-500" selectable>
                {session.message}
              </T>
            </View>
          ) : null}
        </Card>

        <Link href="/practice" asChild>
          <Button label="เริ่มทำข้อสอบ (5 ข้อ จับเวลา 5 นาที)" />
        </Link>

        {session.kind === 'signed-in' ? (
          <Button
            variant="ghost"
            label="ออกจากระบบ"
            onPress={() => {
              authClient.signOut();
            }}
          />
        ) : null}

        <Diagnostics liffLabel={describeLiff(liff)} />
      </ScrollView>
    </SafeAreaView>
  );
}

function describeLiff(liff: ReturnType<typeof useLiffStatus>): string {
  switch (liff.state) {
    case 'disabled':
      return 'disabled (no LIFF ID for this host)';
    case 'pending':
      return liff.redirecting ? 'init… (liff.state redirect)' : 'init…';
    case 'ready':
      return `ready · ${liff.inClient ? 'in LINE' : 'external browser'} · loggedIn=${liff.loggedIn} · os=${liff.os ?? '?'}`;
    case 'error':
      return `error · ${liff.message}`;
  }
}

/** Small diagnostics block so testers can report what they see on each device. */
function Diagnostics({ liffLabel }: { liffLabel: string }) {
  const [me, setMe] = useState<string>('…');
  const [timing, setTiming] = useState<string>('');
  // Client-only values go through state so the static HTML and the first client render match.
  const [client, setClient] = useState<{ ua: string; boot: string } | null>(null);
  useEffect(() => {
    setClient({ ua: typeof navigator !== 'undefined' ? navigator.userAgent : Platform.OS, boot: bootUrl.split('#')[0] });
    fetch(`${getApiOrigin()}/api/me`, { credentials: 'include' })
      .then((r) => r.json() as Promise<MeResponse>)
      .then((d) => setMe(d.user ? `${d.user.name} (${d.sessionSource})` : 'no session'))
      .catch((e) => setMe(`error: ${String(e)}`));
    if (Platform.OS === 'web') {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const update = () =>
        setTiming(
          [
            nav ? `DOMContentLoaded ${Math.round(nav.domContentLoadedEventEnd)}ms` : null,
            liffReadyAt ? `liff.init ${Math.round(liffReadyAt - liffStartedAt)}ms` : null,
          ]
            .filter(Boolean)
            .join(' · '),
        );
      update();
      const id = setInterval(update, 1000);
      return () => clearInterval(id);
    }
  }, []);
  return (
    <View className="mt-6 gap-1 rounded-xl border border-ink-500/20 p-3">
      <T className="text-xs font-bold text-ink-500">ข้อมูลสำหรับทดสอบ (diagnostics)</T>
      <T className="text-xs text-ink-500" selectable>
        LIFF: {liffLabel}
      </T>
      <T className="text-xs text-ink-500" selectable>
        /api/me: {me}
      </T>
      {timing ? (
        <T className="text-xs text-ink-500" selectable>
          {timing}
        </T>
      ) : null}
      {client ? (
        <T className="text-xs text-ink-500" selectable numberOfLines={2}>
          UA: {client.ua}
        </T>
      ) : null}
      {client?.boot ? (
        <T className="text-xs text-ink-500" selectable numberOfLines={1}>
          boot: {client.boot}
        </T>
      ) : null}
    </View>
  );
}
