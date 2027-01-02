import type { FreeRankAllResponse, FreeRankRow } from '@beeready/shared';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';

import { Byline } from '@/components/bee/layout';
import { FreeHeader, Tag } from '@/components/free/parts';
import { RankRow } from '@/components/free/ranking';
import { T } from '@/components/free/text';
import { C } from '@/components/free/tokens';
import { ErrorState, Loading, Screen } from '@/components/ui';
import { api } from '@/lib/api';
import { useKruFonts } from '@/lib/fonts';
import { freePlayerId, savedFreeProfile } from '@/lib/free-player';

function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

function Countdown({ endsAt }: { endsAt: number }) {
  const [left, setLeft] = useState(() => endsAt - Date.now());
  useEffect(() => {
    let id: ReturnType<typeof setInterval> | null = null;
    const tick = () => setLeft(endsAt - Date.now());
    const stop = () => {
      if (id) {
        clearInterval(id);
        id = null;
      }
    };
    const start = () => {
      if (id) return;
      if (Platform.OS === 'web' && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      tick();
      id = setInterval(tick, 1000);
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') stop();
      else start();
    };
    start();
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      stop();
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, [endsAt]);
  return (
    <T className="text-sm" style={{ color: C.muted }}>
      ⏱ รีเซ็ตใน {countdown(left)}
    </T>
  );
}

/**
 * The whole daily ranking ("ดูทั้งหมด", approved R): all or my major only, 50 a page, top 3 with
 * medals, and my own row stuck to the bottom of the screen.
 */
export default function FreeRankAll() {
  useKruFonts();
  const [player] = useState(() => (typeof window !== 'undefined' ? freePlayerId() : ''));
  const major = typeof window !== 'undefined' ? savedFreeProfile()?.major : undefined;
  const [mine, setMine] = useState(false);
  const [data, setData] = useState<FreeRankAllResponse | null>(null);
  const [rows, setRows] = useState<FreeRankRow[]>([]);
  const [failed, setFailed] = useState(false);
  const [endsAt, setEndsAt] = useState(0);
  const alive = useRef(true);
  const reqGen = useRef(0);
  const inFlight = useRef(false);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const load = (offset = 0) => {
    if (offset > 0 && inFlight.current) return;
    const gen = offset === 0 ? ++reqGen.current : reqGen.current;
    inFlight.current = true;
    setFailed(false);
    api
      .freeRankAll(player, { major: mine ? major : undefined, offset })
      .then(
        (d) => {
          if (!alive.current || gen !== reqGen.current) return;
          setData(d);
          setRows((old) => (offset ? [...old, ...d.rows] : d.rows));
        },
        () => {
          if (!alive.current || gen !== reqGen.current) return;
          setFailed(true);
        },
      )
      .finally(() => {
        if (gen === reqGen.current) inFlight.current = false;
      });
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    load(0);
    return () => {
      reqGen.current += 1;
      inFlight.current = false;
    };
  }, [mine]);
  useEffect(() => {
    let mounted = true;
    api.freeRound().then(
      (r) => {
        if (mounted) setEndsAt(r.current.endsAt - (r.now - Date.now()));
      },
      () => undefined,
    );
    return () => {
      mounted = false;
    };
  }, []);

  const pinnedMe = data?.me ? (
    <View
      pointerEvents="box-none"
      style={Platform.OS === 'web' ? ({ position: 'fixed' } as object) : undefined}
      className={Platform.OS === 'web' ? 'bottom-3 left-4 right-4 z-20 items-center md:bottom-4' : 'px-4 pb-3 pt-1 items-center'}
    >
      <View style={[{ borderColor: C.cocoa, boxShadow: '0 10px 24px -8px rgba(40,22,12,.35)' } as object]} className="w-full max-w-[568px] overflow-hidden rounded-[18px] border-[1.5px] bg-white">
        <RankRow r={data.me} first />
      </View>
    </View>
  ) : null;

  return (
    <Screen testID="free-rank-all-screen" bottom={Platform.OS !== 'web' ? pinnedMe : undefined}>
      <View className="mx-auto w-full max-w-[568px] flex-1 pb-28">
        <FreeHeader />
        <Pressable
          accessibilityRole="link"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/free'))}
          style={{ borderColor: C.cocoa }}
          className="self-start rounded-xl border-[1.5px] px-[18px] py-2.5"
        >
          <T className="text-[17px]" style={{ color: C.cocoa }}>
            ← กลับไปผลของฉัน
          </T>
        </Pressable>
        <View className="mb-3 mt-5 flex-row items-center justify-between">
          <Tag>{`อันดับวันนี้${data ? ` · ${data.total} คน` : ''}`}</Tag>
          {endsAt ? <Countdown endsAt={endsAt} /> : null}
        </View>
        {major ? (
          <View className="mb-3 flex-row gap-2">
            {[
              { on: !mine, label: 'ทั้งหมด', set: false },
              { on: mine, label: 'วิชาเอกเดียวกับฉัน', set: true },
            ].map((f) => (
              <Pressable
                key={f.label}
                accessibilityRole="tab"
                accessibilityState={{ selected: f.on }}
                onPress={() => setMine(f.set)}
                style={{ borderColor: C.cocoa, backgroundColor: f.on ? C.skyPale : '#fff' }}
                className="rounded-full border-[1.5px] px-3.5 py-1.5"
                testID={f.set ? 'free-rank-major' : 'free-rank-everyone'}
              >
                <T className={`text-[15px] ${f.on ? 'font-bold' : 'font-medium'}`} style={{ color: C.cocoa }}>
                  {f.label}
                </T>
              </Pressable>
            ))}
          </View>
        ) : null}
        {failed ? (
          <ErrorState message="โหลดอันดับไม่สำเร็จ" onRetry={() => load(0)} />
        ) : !data ? (
          <Loading />
        ) : rows.length === 0 ? (
          <T style={{ color: C.cocoa }}>ยังไม่เปิดอันดับวันนี้</T>
        ) : (
          <View style={{ borderColor: C.cocoa }} className="overflow-hidden rounded-[24px] border-[1.5px] bg-white" testID="free-rank-list">
            {rows.map((r, i) => (
              <RankRow key={r.rank} r={r} first={i === 0} medals />
            ))}
            {data.nextOffset !== null ? (
              <Pressable accessibilityRole="button" onPress={() => load(data.nextOffset!)} style={{ borderTopColor: '#EADBBE' }} className="min-h-[44px] items-center justify-center border-t">
                <T className="font-bold underline" style={{ color: C.cocoa }}>
                  ดูเพิ่ม {data.nextOffset + 1}-{Math.min(data.nextOffset + 50, data.total)}
                </T>
              </Pressable>
            ) : null}
          </View>
        )}
        <Byline className="pt-10" />
      </View>
      {Platform.OS === 'web' ? pinnedMe : null}
    </Screen>
  );
}
