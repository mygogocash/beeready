import { type RankingResponse, formatTimeLeft } from '@beeready/shared';
import { useRouter } from 'expo-router';
import { type ReactNode, type RefObject, useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, type HostInstance, type LayoutChangeEvent, Platform, View } from 'react-native';

import { Block } from '@/components/home/skeleton';
import { Icon } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { Champions, RankRow, xpLabel } from '@/components/ranking/board';
import { Button, ErrorState, Screen, T } from '@/components/ui';
import { track } from '@/lib/analytics';
import { useRanking } from '@/lib/ranking';
import { useStore } from '@/lib/store';

/**
 * Ranking (tab อันดับ): the weekly XP league. This week's top 50 with the learner's own row
 * highlighted (and pinned at the bottom while it is off screen or outside the top 50), the time
 * left, and last week's final top 3. Names only: the server never sends user IDs.
 */
export default function Ranking() {
  const hydrated = useStore((s) => s.hydrated);
  // The tab renders only while focused (see (tabs)/_layout.tsx), so this is once per visit.
  useEffect(() => track('ranking_view', {}), []);
  const ranking = useRanking();
  const rowRef = useRef<HostInstance>(null);
  const viewport = useRef({ top: 0, height: 0 });
  const [rowVisible, setRowVisible] = useState(false);

  const board = ranking.data?.current ?? null;
  const me = board?.me ?? null;
  const meInTop = !!me?.inTop;
  const pinned = !!board && !!me?.rank && board.players > 0 && (!me.inTop || !rowVisible);
  const useWebObserver = Platform.OS === 'web' && typeof IntersectionObserver !== 'undefined';

  // Native fallback: check if the learner's row is inside the scroll area.
  const check = useCallback(() => {
    if (useWebObserver) return;
    const row = rowRef.current;
    const { top, height } = viewport.current;
    if (!row || height === 0) {
      setRowVisible(false);
      return;
    }
    row.measureInWindow((_x, y, _w, h) => setRowVisible(y + h > top + 8 && y < top + height - 8));
  }, [useWebObserver]);

  useEffect(() => {
    if (!useWebObserver) return;
    if (!meInTop) {
      setRowVisible(false);
      return;
    }
    const el = rowRef.current as unknown as Element | null;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setRowVisible(entry.isIntersecting);
      },
      { threshold: 0.05 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [useWebObserver, meInTop, board]);

  useEffect(() => {
    if (useWebObserver) return;
    const sub = Dimensions.addEventListener('change', check);
    return () => sub.remove();
  }, [check, useWebObserver]);

  return (
    <Screen
      inTabs
      width="wide"
      testID="ranking"
      scrollProps={
        useWebObserver
          ? undefined
          : {
              scrollEventThrottle: 32,
              onScroll: check,
              onLayout: (e: LayoutChangeEvent) => {
                viewport.current = { top: e.nativeEvent.layout.y, height: e.nativeEvent.layout.height };
                check();
              },
            }
      }
      footer={pinned && me ? <PinnedMe board={board!} /> : undefined}
    >
      {!hydrated || ranking.status === 'loading' ? (
        <RankingSkeleton />
      ) : ranking.status === 'error' && !ranking.data ? (
        <View className="gap-4 pt-4">
          <Header msLeft={null} />
          <ErrorState message="โหลดตารางอันดับไม่สำเร็จ ต้องเชื่อมต่ออินเทอร์เน็ตก่อน" onRetry={ranking.retry} />
        </View>
      ) : ranking.data ? (
        <View className="gap-4 pt-4">
          <Header msLeft={ranking.msLeft} />
          {ranking.status === 'error' ? <RefreshError onRetry={ranking.retry} /> : null}
          <MyTiles board={ranking.data.current} msLeft={ranking.msLeft} />
          <View className="gap-4 md:flex-row md:items-start md:gap-6">
            <View className="gap-4 md:flex-1">
              <BoardList board={ranking.data.current} rowRef={rowRef} onRowLayout={check} />
            </View>
            <View className="gap-4 md:w-[340px] lg:w-[400px]">
              <Champions previous={ranking.data.previous} />
              <Rules cap={ranking.data.current.dailyCap} />
            </View>
          </View>
        </View>
      ) : null}
    </Screen>
  );
}

/** A refresh failed: the board loaded before stays on screen, with this above it. */
function RefreshError({ onRetry }: { onRetry: () => void }) {
  return (
    <View testID="ranking-refresh-error" accessibilityRole="alert" className="flex-row items-center gap-2 rounded-2xl bg-bad-50 py-1 pl-3 pr-1">
      <Icon name="info" size={18} color="#A12F2F" />
      <T className="flex-1 text-sm text-bad-700">อัปเดตอันดับไม่สำเร็จ ที่เห็นอยู่อาจยังไม่ใช่ล่าสุด</T>
      <Button testID="ranking-refresh-retry" variant="plain" label="ลองอีกครั้ง" onPress={onRetry} />
    </View>
  );
}

function Header({ msLeft }: { msLeft: number | null }) {
  return (
    <View className="flex-row items-center gap-3 px-1">
      <View className="flex-1 gap-0.5">
        <T accessibilityRole="header" className="text-2xl font-bold text-navy-900">
          อันดับประจำสัปดาห์
        </T>
        <T className="text-sm text-ink-500">ลีก XP เริ่มใหม่ทุกวันจันทร์ 00:00 น.</T>
        {msLeft !== null ? (
          <View testID="ranking-time-left" className="mt-1 flex-row items-center gap-1.5 self-start rounded-full bg-navy-50 px-3 py-0.5">
            <Icon name="clock" size={14} color="#33447A" />
            <T className="text-xs font-bold text-navy-700">เหลือเวลา {formatTimeLeft(msLeft)}</T>
          </View>
        ) : null}
      </View>
      <Bee mood="happy" size={64} />
    </View>
  );
}

const TILE = 'min-h-16 flex-1 justify-center gap-0.5 rounded-2xl border border-ink-100 bg-white px-2.5 py-2 md:px-3';

function Tile({ testID, icon, label, value, a11y }: { testID: string; icon: ReactNode; label: string; value: string; a11y: string }) {
  return (
    <View testID={testID} accessible accessibilityLabel={a11y} className={TILE}>
      <View className="flex-row items-center gap-1">
        {icon}
        <T className="shrink text-xs text-ink-500" numberOfLines={1}>
          {label}
        </T>
      </View>
      <T className="text-base font-bold text-navy-900 md:text-lg" numberOfLines={1}>
        {value}
      </T>
    </View>
  );
}

/** The learner's week at a glance, in the home screen's tile style. */
function MyTiles({ board, msLeft }: { board: RankingResponse; msLeft: number }) {
  const { me } = board;
  return (
    <View className="flex-row gap-2" testID="ranking-me">
      <Tile
        testID="ranking-my-rank"
        icon={<Icon name="trophy" size={16} color={me.rank ? '#B37F00' : '#A6ACBF'} />}
        label="อันดับ"
        value={me.rank ? `ที่ ${me.rank.toLocaleString('th-TH')}` : 'ยังไม่มี'}
        a11y={me.rank ? `อันดับของคุณ ที่ ${me.rank} จาก ${board.players} คน` : 'ยังไม่มีอันดับสัปดาห์นี้'}
      />
      <Tile
        testID="ranking-my-xp"
        icon={<Icon name="bolt" size={16} color="#F5B400" />}
        label="XP สัปดาห์นี้"
        value={xpLabel(me.xp)}
        a11y={`XP สัปดาห์นี้ ${me.xp}`}
      />
      <Tile
        testID="ranking-players"
        icon={<Icon name="user" size={16} color="#33447A" />}
        label="ผู้เข้าร่วม"
        value={`${board.players.toLocaleString('th-TH')} คน`}
        a11y={`ผู้เข้าร่วมสัปดาห์นี้ ${board.players} คน, เหลือเวลา ${formatTimeLeft(msLeft)}`}
      />
    </View>
  );
}

function BoardList({
  board,
  rowRef,
  onRowLayout,
}: {
  board: RankingResponse;
  rowRef: RefObject<HostInstance | null>;
  onRowLayout: () => void;
}) {
  const router = useRouter();
  if (board.players === 0 || board.top.length === 0) {
    return (
      <View testID="ranking-empty" className="items-center gap-3 rounded-3xl border border-ink-100 bg-white px-5 py-8">
        <View className="h-28 w-28 items-center justify-center rounded-full bg-honey-100">
          <Bee mood="cheer" size={92} />
        </View>
        <T className="text-center text-xl font-bold text-navy-900">สัปดาห์นี้ยังไม่มีใครได้ XP</T>
        <T className="max-w-[360px] text-center text-ink-700">ทำบทเรียนสักบทเพื่อขึ้นเป็นที่ 1 ของสัปดาห์ ชื่อของคุณจะขึ้นตารางทันที</T>
        <Button
          testID="ranking-start"
          variant="honey"
          label="ไปเรียนเลย"
          className="mt-1 self-stretch md:self-center md:px-10"
          icon={<Icon name="play" size={18} color="#0C1633" />}
          onPress={() => router.navigate('/')}
        />
      </View>
    );
  }
  return (
    <View testID="ranking-list" className="gap-1 rounded-3xl border border-ink-100 bg-white px-3 py-4 md:px-4">
      <T className="px-2 pb-2 font-bold text-navy-900">{board.top.length >= 50 ? '50 อันดับแรก' : 'อันดับสัปดาห์นี้'}</T>
      {board.top.map((row) =>
        row.me ? (
          <RankRow key={row.rank} row={row} rowRef={rowRef} onLayout={onRowLayout} />
        ) : (
          <RankRow key={row.rank} row={row} />
        ),
      )}
      {board.me.rank && !board.me.inTop ? (
        <T className="px-2 pt-2 text-center text-xs text-ink-500">
          คุณอยู่ที่ {board.me.rank.toLocaleString('th-TH')} อีกนิดเดียวก็ติด 50 อันดับแรก
        </T>
      ) : null}
    </View>
  );
}

/** The learner's own row, pinned above the tab bar while it is not on screen. */
function PinnedMe({ board }: { board: RankingResponse }) {
  const { me } = board;
  if (!me.rank) return null;
  return (
    <View testID="ranking-pinned">
      <RankRow testID="ranking-pinned-row" row={{ rank: me.rank, name: me.name, xp: me.xp, me: true }} />
    </View>
  );
}

function Rules({ cap }: { cap: number }) {
  return (
    <View testID="ranking-rules" className="gap-2 rounded-3xl border border-ink-100 bg-white p-5">
      <T className="font-bold text-navy-900">นับ XP อย่างไร</T>
      <Rule>XP จากบทเรียน แบบฝึก และข้อสอบเสมือนจริงที่ส่งแล้ว</Rule>
      <Rule>ข้อสอบเสมือนจริงแต่ละชุดนับเฉพาะครั้งแรก</Rule>
      <Rule>{`นับสูงสุดวันละ ${cap.toLocaleString('th-TH')} XP`}</Rule>
      <Rule>ตั้งชื่อที่แสดงได้ที่แท็บ ฉัน</Rule>
    </View>
  );
}

function Rule({ children }: { children: string }) {
  return (
    <View className="flex-row items-start gap-2">
      <View className="pt-0.5">
        <Icon name="check" size={16} color="#12805C" />
      </View>
      <T className="flex-1 text-sm text-ink-700">{children}</T>
    </View>
  );
}

function RankingSkeleton() {
  return (
    <View className="gap-4 pt-4" accessibilityLabel="กำลังโหลด" testID="ranking-skeleton">
      <Block className="h-16 w-64" />
      <View className="flex-row gap-2">
        <Block className="h-16 flex-1" />
        <Block className="h-16 flex-1" />
        <Block className="h-16 flex-1" />
      </View>
      <View className="gap-4 md:flex-row">
        <View className="gap-2 md:flex-1">
          {Array.from({ length: 6 }, (_, i) => (
            <Block key={i} className="h-14" />
          ))}
        </View>
        <Block className="h-40 md:w-[340px] lg:w-[400px]" />
      </View>
    </View>
  );
}
