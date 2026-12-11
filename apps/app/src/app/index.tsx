import type { MeResponse } from '@beeready/shared';
import { Image } from 'react-native';
import { Link } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, View } from 'react-native';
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

/**
 * Diagnostics so testers can report what they see on each device. One status line is always shown;
 * details (UA, boot URL, timings) are behind a tap so they do not become the page's LCP element.
 */
function Diagnostics({ liffLabel }: { liffLabel: string }) {
  const [me, setMe] = useState<string>('…');
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState<string[]>([]);
  useEffect(() => {
    fetch(`${getApiOrigin()}/api/me`, { credentials: 'include' })
      .then((r) => r.json() as Promise<MeResponse>)
      .then((d) => setMe(d.user ? `${d.user.name} (${d.sessionSource})` : 'no session'))
      .catch((e) => setMe(`error: ${String(e)}`));
  }, []);
  useEffect(() => {
    if (!open) return;
    const lines: string[] = [];
    if (Platform.OS === 'web') {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      if (nav) lines.push(`DOMContentLoaded ${Math.round(nav.domContentLoadedEventEnd)}ms · load ${Math.round(nav.loadEventEnd)}ms`);
      if (liffReadyAt) lines.push(`liff.init ${Math.round(liffReadyAt - liffStartedAt)}ms`);
      lines.push(`UA: ${navigator.userAgent}`);
      if (bootUrl) lines.push(`boot: ${bootUrl.split('#')[0]}`);
    }
    setDetails(lines);
  }, [open]);
  return (
    <Pressable onPress={() => setOpen((o) => !o)} className="mt-6 gap-1 rounded-xl border border-ink-500/20 p-3">
      <T className="text-xs text-ink-500" selectable>
        LIFF: {liffLabel} · /api/me: {me} {open ? '▾' : '▸'}
      </T>
      {open
        ? details.map((line) => (
            <T key={line} className="text-xs text-ink-500" selectable>
              {line}
            </T>
          ))
        : null}
    </Pressable>
  );
}
