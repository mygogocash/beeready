import { type FocusItem, SCORE_STATUS_TEXT, type ScoreLine } from '@beeready/shared';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { T } from '@/components/ui';

/**
 * The focus analysis block (Home and each ภาค page): a big total and one column per part or
 * subject against the dashed pass line, then the focus chips.
 */

const COLUMN_HEIGHT = 140;

export function ScoreColumn({ label, line, passPct }: { label: string; line: ScoreLine; passPct: number }) {
  const fill = line.pct === null ? 0 : Math.max(2, line.pct);
  return (
    <View testID={`score-${label}`} className="w-20 items-center gap-1">
      <View style={{ height: COLUMN_HEIGHT }} className="w-12 justify-end overflow-hidden rounded-xl border border-white/60">
        <View style={{ height: `${fill}%` }} className={line.status === 'focus' || line.status === 'near' ? 'bg-honey-300' : 'bg-white'} />
        <View style={{ bottom: `${passPct}%` }} className="absolute left-0 right-0 border-t border-dashed border-honey-300" />
      </View>
      <T className="text-xl font-bold text-white">{line.pct === null ? '–' : `${line.pct}%`}</T>
      <T className="text-center text-sm text-white">{label}</T>
      <T className="text-xs text-white/70">{SCORE_STATUS_TEXT[line.status]}</T>
    </View>
  );
}

export function AnalysisBlock({
  kicker,
  total,
  note,
  passPct,
  columns,
  empty,
}: {
  kicker: string;
  total: ScoreLine;
  note: string;
  passPct: number;
  columns: { label: string; line: ScoreLine }[];
  /** First visit: no score yet, a call to action instead of the note. */
  empty?: ReactNode;
}) {
  return (
    <View testID="analysis" className="flex-row flex-wrap items-center justify-between gap-6 rounded-[40px] bg-navy-900 p-8">
      <View className="min-w-[220px] flex-1 gap-2">
        <T className="self-start rounded bg-honey-300 px-2 text-sm font-bold">{kicker}</T>
        <T className="text-6xl font-bold text-honey-300">{total.pct === null ? '–' : `${total.pct}%`}</T>
        {empty ?? <T className="text-sm text-white">{note}</T>}
      </View>
      <View className="gap-2">
        <T className="text-xs text-honey-300">เกณฑ์ผ่าน {passPct}%</T>
        <View className="flex-row gap-4">
          {columns.map((c) => (
            <ScoreColumn key={c.label} label={c.label} line={c.line} passPct={passPct} />
          ))}
        </View>
      </View>
    </View>
  );
}

export function FocusChips({ items }: { items: FocusItem[] }) {
  if (!items.length) return null;
  return (
    <View testID="focus-chips" className="flex-row flex-wrap items-center gap-2">
      <T className="rounded bg-honey-200 px-2 text-sm font-bold">จุดที่ควรเน้นก่อน</T>
      {items.map((f, i) => (
        <View key={f.label} className="flex-row items-center gap-2 rounded-xl border border-ink-300 px-3 py-1">
          <T className="text-sm font-bold">{i + 1}</T>
          <T className="text-sm">{f.label}</T>
          <T className="text-sm font-bold">{f.pct === null ? '–' : `${f.pct}%`}</T>
        </View>
      ))}
    </View>
  );
}

/** A thin bar with the pass line, e.g. "สอบชุดเต็มล่าสุด 64%" on the ภาค banner. */
export function PassBar({ pct, passPct }: { pct: number | null; passPct: number }) {
  return (
    <View className="w-56 gap-1">
      <View className="h-2 overflow-hidden rounded-full border border-ink-700">
        <View style={{ width: `${pct ?? 0}%` }} className="h-full bg-ink-900" />
        <View style={{ left: `${passPct}%` }} className="absolute bottom-0 top-0 w-0.5 bg-ink-900" />
      </View>
      <T className="text-xs text-ink-500">เกณฑ์ผ่าน {passPct}%</T>
    </View>
  );
}
