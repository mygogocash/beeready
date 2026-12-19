import type { RankingResponse, RankingRow } from '@beeready/shared';
import type { Ref } from 'react';
import { type HostInstance, type LayoutChangeEvent, View } from 'react-native';

import { Icon } from '@/components/icons';
import { Chip, T } from '@/components/ui';

/** XP as Thai readers write numbers: "1,234 XP". */
export function xpLabel(xp: number): string {
  return `${xp.toLocaleString('th-TH')} XP`;
}

/** The letter for a name's avatar: the first Thai consonant, English letter or digit. */
function initial(name: string): string {
  return /[\u0E01-\u0E2EA-Za-z0-9\u0E50-\u0E59]/.exec(name)?.[0]?.toUpperCase() ?? '?';
}

const MEDAL: Record<number, { box: string; text: string; label: string }> = {
  1: { box: 'bg-honey-400', text: 'text-navy-900', label: 'อันดับ 1' },
  2: { box: 'bg-navy-100', text: 'text-navy-800', label: 'อันดับ 2' },
  3: { box: 'bg-honey-200', text: 'text-honey-700', label: 'อันดับ 3' },
};

/** Rank number: a coloured disc for the top 3, a plain number after that. */
export function RankBadge({ rank, size = 'md' }: { rank: number; size?: 'md' | 'lg' }) {
  const medal = MEDAL[rank];
  const box = size === 'lg' ? 'h-11 w-11' : 'h-8 w-8';
  if (!medal) {
    return (
      <View className={`${box} items-center justify-center`}>
        <T className="text-sm font-bold text-ink-500">{rank}</T>
      </View>
    );
  }
  return (
    <View className={`${box} items-center justify-center rounded-full ${medal.box}`}>
      <T className={`${size === 'lg' ? 'text-lg' : 'text-sm'} font-bold ${medal.text}`}>{rank}</T>
    </View>
  );
}

/** The name's first letter in a disc; tablet only, so a phone row keeps its width for the name. */
function Avatar({ name, me }: { name: string; me: boolean }) {
  return (
    <View className={`hidden h-9 w-9 items-center justify-center rounded-full md:flex ${me ? 'bg-honey-300' : 'bg-navy-50'}`}>
      <T className={`text-sm font-bold ${me ? 'text-navy-900' : 'text-navy-700'}`}>{initial(name)}</T>
    </View>
  );
}

/** One row of the board. The user's own row is highlighted and marked "คุณ". */
export function RankRow({
  row,
  rowRef,
  onLayout,
  testID,
}: {
  row: RankingRow;
  rowRef?: Ref<HostInstance>;
  onLayout?: (e: LayoutChangeEvent) => void;
  testID?: string;
}) {
  return (
    <View
      ref={rowRef}
      onLayout={onLayout}
      testID={testID ?? (row.me ? 'ranking-row-me' : `ranking-row-${row.rank}`)}
      accessible
      accessibilityLabel={`อันดับ ${row.rank} ${row.name}${row.me ? ' (คุณ)' : ''} ${xpLabel(row.xp)}`}
      className={`min-h-14 flex-row items-center gap-3 rounded-2xl px-2 py-2 ${row.me ? 'border border-honey-300 bg-honey-50' : ''}`}
    >
      <RankBadge rank={row.rank} />
      <Avatar name={row.name} me={row.me} />
      <View className="flex-1 flex-row items-center gap-2">
        <T className={`shrink text-base ${row.me ? 'font-bold text-navy-900' : 'text-ink-900'}`} numberOfLines={1}>
          {row.name}
        </T>
        {row.me ? <Chip label="คุณ" className="bg-honey-200" textClassName="text-honey-700" /> : null}
      </View>
      <T className="text-base font-bold text-navy-900">{xpLabel(row.xp)}</T>
    </View>
  );
}

/** Last week's final top 3, the winner in the middle. */
export function Champions({ previous }: { previous: RankingResponse | null }) {
  const top = previous?.top.slice(0, 3) ?? [];
  const order = [top[1], top[0], top[2]];
  return (
    <View testID="ranking-champions" className="gap-3 rounded-3xl border border-ink-100 bg-white p-5">
      <View className="flex-row items-center gap-2">
        <Icon name="trophy" size={20} color="#B37F00" />
        <T className="flex-1 font-bold text-navy-900">แชมป์สัปดาห์ที่แล้ว</T>
        {previous && !previous.week.final ? (
          <T testID="ranking-champions-settling" className="text-xs text-ink-500">
            กำลังสรุปผล
          </T>
        ) : null}
      </View>
      {top.length === 0 ? (
        <T className="text-sm text-ink-500">สัปดาห์ที่แล้วยังไม่มีแชมป์ สัปดาห์นี้มาเป็นคนแรกกัน</T>
      ) : (
        <View className="flex-row items-end gap-2">
          {order.map((row, i) =>
            row ? (
              <View
                key={row.rank}
                testID={`champion-${row.rank}`}
                accessible
                accessibilityLabel={`${MEDAL[row.rank]?.label ?? `อันดับ ${row.rank}`} ${row.name} ${xpLabel(row.xp)}`}
                className={`flex-1 items-center gap-1 rounded-2xl px-1 ${row.rank === 1 ? 'bg-honey-50 pb-3 pt-4' : 'pb-2 pt-2'} ${row.me ? 'border border-honey-300' : ''}`}
              >
                <RankBadge rank={row.rank} size={row.rank === 1 ? 'lg' : 'md'} />
                <T className="text-center text-sm font-bold text-ink-900" numberOfLines={2}>
                  {row.name}
                </T>
                <T className="text-xs text-ink-500">{xpLabel(row.xp)}</T>
              </View>
            ) : (
              <View key={`empty-${i}`} className="flex-1" />
            ),
          )}
        </View>
      )}
    </View>
  );
}
