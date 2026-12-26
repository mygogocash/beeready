import type { FreeRankResponse, FreeRankRow } from '@beeready/shared';
import { Link } from 'expo-router';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { Sticker, type StickerName } from '@/components/bee';
import { T } from '@/components/free/text';

import { Tag } from './parts';
import { C } from './tokens';

const LINE = '#EADBBE';

/** 5:26 */
export function mmss(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The first letter of a nickname, skipping a Thai leading vowel (เ แ โ ใ ไ). */
function initial(name: string): string {
  return [...name.replace(/^[เแโใไ]/, '')][0] ?? '?';
}

function Avatar({ name, size = 36, honey, bg }: { name: string; size?: number; honey?: boolean; bg?: string }) {
  return (
    <View
      style={[
        { width: size, height: size, borderRadius: size / 2, borderColor: C.cocoa, backgroundColor: honey ? C.honey : (bg ?? C.card) },
        honey ? ({ boxShadow: '0 0 0 6px rgba(255,201,60,.35)' } as object) : null,
      ]}
      className="items-center justify-center border-[1.5px]"
    >
      <T className="font-bold" style={{ color: C.cocoa, fontSize: Math.round(size * 0.4) }}>
        {initial(name)}
      </T>
    </View>
  );
}

const MEDAL: Record<number, { icon: string; bg: string }> = { 1: { icon: '🥇', bg: C.honey }, 2: { icon: '🥈', bg: '#E3E7EC' }, 3: { icon: '🥉', bg: '#F4C08E' } };

export function RankRow({ r, first, medals }: { r: FreeRankRow; first?: boolean; medals?: boolean }) {
  const medal = medals ? MEDAL[r.rank] : undefined;
  return (
    <View
      testID={r.me ? 'free-rank-me' : undefined}
      style={[{ borderTopColor: LINE, borderTopWidth: first ? 0 : 1 }, r.me ? ({ backgroundColor: C.skyPale, boxShadow: `inset 4px 0 0 ${C.cocoa}` } as object) : null]}
      className="flex-row items-center gap-2.5 px-3 py-2.5 md:gap-3 md:px-[18px] md:py-3"
    >
      <T className="w-7 text-center text-lg font-bold md:w-[34px]" style={{ color: C.cocoa }}>
        {medal ? medal.icon : r.rank}
      </T>
      <Avatar name={r.nickname} size={34} bg={medal?.bg} />
      <T className={`flex-1 text-base md:text-[17px] ${r.me ? 'font-bold' : 'font-medium'}`} style={{ color: C.cocoa }} numberOfLines={1}>
        {r.nickname}
        {r.me ? ' (คุณ)' : ''}
      </T>
      <T className="text-lg font-bold" style={{ color: C.cocoa }}>
        {r.score}/10
      </T>
      <T className="w-[50px] text-right text-[13px] md:w-[58px] md:text-sm" style={{ color: C.muted }}>
        {mmss(r.ms)}
      </T>
    </View>
  );
}

export function RankHead({ resetIn }: { resetIn: string }) {
  return (
    <View className="mb-3 flex-row items-center justify-between">
      <Tag>อันดับวันนี้</Tag>
      <T className="text-sm" style={{ color: C.muted }}>
        ⏱ รีเซ็ตใน {resetIn}
      </T>
    </View>
  );
}

/** Not 100 players yet: the hourglass bee and how many played so far. */
export function RankLock({ rank }: { rank: FreeRankResponse }) {
  const narrow = useWindowDimensions().width < 700;
  return (
    <View testID="free-rank-lock" style={{ borderColor: C.cocoa }} className={`gap-5 rounded-[24px] border-[1.5px] bg-white p-5 md:p-6 ${narrow ? 'items-center' : 'flex-row items-center'}`}>
      <Sticker name="bee-hourglass" size={96} />
      <View className={`flex-1 ${narrow ? 'w-full items-center' : ''}`}>
        <T className="text-xl font-bold md:text-[18px]" style={{ color: C.cocoa }}>
          ครบ {rank.minPlayers} คน เปิดอันดับ
        </T>
        <T className="mt-1 text-center md:text-left" style={{ color: C.cocoa }}>
          คะแนนคุณถูกเก็บไว้แล้ว กลับมาดูอีกทีนะ
        </T>
        <View className="mt-3 h-3 w-full overflow-hidden rounded-full" style={{ backgroundColor: LINE }}>
          <View className="h-full rounded-full" style={{ backgroundColor: C.cocoa, width: `${Math.min(100, (rank.total / rank.minPlayers) * 100)}%` }} />
        </View>
        <View className="mt-1.5 w-full flex-row justify-between">
          <T className="text-sm" style={{ color: C.muted }}>
            ทำแล้ว {rank.total} คน
          </T>
          <T className="text-sm" style={{ color: C.muted }}>
            {rank.minPlayers}
          </T>
        </View>
      </View>
    </View>
  );
}

/** Your place (B's card): #37/214, how many you beat, and what one more right answer is worth. */
function YouCard({ rank }: { rank: FreeRankResponse }) {
  const me = rank.me!;
  // Alone, "/1" and "better than 0%" say nothing; last place gets a cheer instead of "0%".
  const alone = rank.total === 1;
  const line = alone ? 'คุณคือคนแรกของวันนี้!' : me.beatPct > 0 ? `เก่งกว่า ${me.beatPct}% ของคนวันนี้` : 'ทำครบทุกข้อแล้ว เก่งมาก!';
  return (
    <View testID="free-rank-you" style={{ borderColor: C.cocoa }} className="mb-3.5 flex-row items-center gap-3.5 rounded-[24px] border-[1.5px] bg-white p-4 md:gap-5 md:px-6 md:py-5">
      <View className="flex-row items-baseline">
        <T className="text-[34px] font-bold leading-none md:text-[40px]" style={{ color: C.cocoa }}>
          #{me.rank}
        </T>
        {alone ? null : (
          <T className="ml-1 text-lg font-bold md:text-[18px]" style={{ color: C.cocoa }}>
            /{rank.total}
          </T>
        )}
      </View>
      <View className="flex-1 items-start">
        <T className="text-[15px] md:text-[17px]" style={{ color: C.cocoa }}>
          {line}
        </T>
        {rank.gainForOneMore > 0 ? (
          <View className="mt-1.5 rounded-full px-3 py-0.5" style={{ backgroundColor: C.honeySoft }}>
            <T className="text-[13px] font-bold md:text-[15px]" style={{ color: C.cocoa }}>
              ถูกอีก 1 ข้อ ขึ้นอีก {rank.gainForOneMore} อันดับ
            </T>
          </View>
        ) : null}
      </View>
      <View className="hidden md:flex">
        <Sticker name="bee-wave" size={84} />
      </View>
    </View>
  );
}

const BLOCK: Record<number, { h: number; bg: string; size: number }> = {
  1: { h: 112, bg: C.honey, size: 34 },
  2: { h: 70, bg: '#E3E7EC', size: 28 },
  3: { h: 54, bg: '#F4C08E', size: 28 },
};

function Podium({ r }: { r: FreeRankRow }) {
  const narrow = useWindowDimensions().width < 700;
  const first = r.rank === 1;
  const b = BLOCK[r.rank]!;
  return (
    <View className="flex-1 items-center gap-1.5">
      {first ? <Sticker name="reward-trophy" size={narrow ? 52 : 64} /> : null}
      <View>
        <Avatar name={r.nickname} size={first ? (narrow ? 56 : 68) : narrow ? 44 : 52} honey={first} />
        {first ? (
          <View className="absolute -right-2 -top-2">
            <Sticker name="reward-medal" size={34} />
          </View>
        ) : null}
      </View>
      <T className="text-sm font-bold md:text-base" style={{ color: C.cocoa }} numberOfLines={1}>
        {r.nickname}
      </T>
      <T className="text-sm font-bold md:text-base" style={{ color: C.cocoa }}>
        {r.score}/10 · {mmss(r.ms)}
      </T>
      <View
        style={[{ height: b.h, backgroundColor: b.bg, borderColor: C.cocoa }, { boxShadow: 'inset 0 -6px 0 rgba(74,44,28,.12)' } as object]}
        className="w-full items-center rounded-t-[14px] border-[1.5px] border-b-0 pt-2"
      >
        <T className="font-bold" style={{ color: C.cocoa, fontSize: b.size }}>
          {r.rank}
        </T>
      </View>
    </View>
  );
}

const CONFETTI: { name: StickerName; style: object }[] = [
  { name: 'reward-confetti-teal-streamer', style: { left: 14, top: 10, width: 44 } },
  { name: 'reward-confetti-coral-curl', style: { right: 20, top: 14, width: 44 } },
  { name: 'reward-confetti-violet-twist', style: { left: '30%', top: 6, width: 30 } },
  { name: 'reward-confetti-pink-square', style: { right: '30%', top: 20, width: 24 } },
  { name: 'reward-star', style: { left: '46%', top: 22, width: 26 } },
  { name: 'reward-sparkles', style: { left: '12%', top: 40, width: 30 } },
];

/**
 * The approved ranking (L, 2026-12-19, "A + B in one page"): your-place card on top, then the
 * podium with trophy, medal and confetti, ranks 4 to 7, ••• and your row, and "ดูทั้งหมด".
 */
export function RankBoard({ rank }: { rank: FreeRankResponse }) {
  const top3 = rank.top.slice(0, 3);
  const order = [top3[1], top3[0], top3[2]].filter((x): x is FreeRankRow => !!x);
  const rest = rank.top.slice(3, 7);
  const me = rank.me;
  const meInTop = !!me && me.rank <= rank.top.length;
  // A podium needs three people: before that, just your place.
  if (me && rank.total < 3)
    return (
      <View testID="free-rank-board">
        <YouCard rank={rank} />
      </View>
    );
  return (
    <View testID="free-rank-board">
      {me ? <YouCard rank={rank} /> : null}
      <View style={{ borderColor: C.cocoa }} className="overflow-hidden rounded-[24px] border-[1.5px] bg-white">
        <View
          style={[{ borderBottomColor: C.cocoa }, { backgroundImage: 'linear-gradient(#FFF4CF,#FBF1D9)' } as object]}
          className="flex-row items-end justify-center gap-3 overflow-hidden border-b-[1.5px] px-[18px] pt-16"
        >
          {CONFETTI.map((c) => (
            <View key={c.name} pointerEvents="none" style={[{ position: 'absolute' }, c.style]}>
              <Sticker name={c.name} size={(c.style as { width: number }).width} />
            </View>
          ))}
          {order.map((r) => (
            <Podium key={r.rank} r={r} />
          ))}
        </View>
        {rest.map((r, i) => (
          <RankRow key={r.rank} r={r} first={i === 0} />
        ))}
        {me && !meInTop ? (
          <>
            <View style={{ borderTopColor: LINE }} className="items-center border-t py-1">
              <T style={{ color: C.muted, letterSpacing: 4 }}>•••</T>
            </View>
            <RankRow r={me} />
          </>
        ) : null}
        <Link href="/free-rank" asChild>
          <Pressable accessibilityRole="link" testID="free-rank-all" style={{ borderTopColor: LINE }} className="min-h-[44px] items-center justify-center border-t">
            <T className="font-bold underline" style={{ color: C.cocoa }}>
              ดูทั้งหมด {rank.total} คน
            </T>
          </Pressable>
        </Link>
      </View>
    </View>
  );
}
