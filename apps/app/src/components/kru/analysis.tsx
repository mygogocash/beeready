import { type FocusItem, SCORE_STATUS_TEXT, type ScoreLine, type SubjectAnalysis } from '@beeready/shared';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { type ColumnStatus, Highlight, NumberChip, PassBar as KitPassBar, ScoreColumns, Text, onDarkSurface } from '@/components/bee';

/**
 * The focus analysis block (Home and each ภาค page, design option 2): a cocoa block with the big
 * total and one column per part or subject against the dashed sky 60% line, then the focus chips.
 */

const COLUMN_STATUS: Record<ScoreLine['status'], ColumnStatus> = { 'not-started': 'none', pass: 'pass', 'just-pass': 'pass', near: 'near', focus: 'focus' };

export function AnalysisBlock({
  kicker,
  total,
  note,
  passPct,
  columns,
  empty,
  action,
  today,
}: {
  kicker: string;
  total: ScoreLine;
  note: string;
  passPct: number;
  columns: { label: string; line: ScoreLine }[];
  /** First visit: no score yet, a call to action instead of the note. */
  empty?: ReactNode;
  /** The block's button, always last (L, 2026-12-19: info first, then the action). */
  action?: ReactNode;
  /** Today's achievement (L, 2026-12-19): questions answered today and how many were right. */
  today?: { done: number; right: number } | null;
}) {
  return (
    <View testID="analysis" {...onDarkSurface} className="flex-row flex-wrap items-center justify-between gap-8 rounded-[32px] bg-cocoa-900 px-6 py-8 md:rounded-[45px] md:px-[60px] md:py-12">
      <View className="min-w-full sm:min-w-[220px] flex-1 gap-3">
        <Highlight size="small">{kicker}</Highlight>
        <Text variant="display" tone="honey">
          {total.pct === null ? '–' : `${total.pct}%`}
        </Text>
        {empty ?? (
          <Text variant="small" tone="white" className="max-w-[320px]">
            {note}
          </Text>
        )}
        {today && today.done > 0 ? (
          <View testID="today-achievement" className="mt-2 flex-row gap-8 border-t border-white/20 pt-4">
            <View>
              <Text variant="h2" tone="honey" testID="today-done">{today.done}</Text>
              <Text variant="small" tone="white70">ข้อที่ทำวันนี้</Text>
            </View>
            <View>
              <Text variant="h2" tone="white" testID="today-right">{today.right}</Text>
              <Text variant="small" tone="white70">ตอบถูก</Text>
            </View>
          </View>
        ) : null}
        {action ? <View className="mt-2 items-start">{action}</View> : null}
      </View>
      <View className="min-w-full sm:min-w-[280px] flex-[1.4] pt-6">
        <ScoreColumns
          passPct={passPct}
          columns={columns.map((c) => {
            const subPass = (c.line as Partial<SubjectAnalysis>).passPct;
            return {
              label: c.label,
              pct: c.line.pct,
              status: COLUMN_STATUS[c.line.status],
              statusText: SCORE_STATUS_TEXT[c.line.status],
              passPct: typeof subPass === 'number' ? subPass : undefined,
              gap: c.line.gap,
              testID: `score-${c.label}`,
            };
          })}
        />
      </View>
    </View>
  );
}

export function FocusChips({ items: all }: { items: FocusItem[] }) {
  // A ภาค not started yet has no weakness to show (L, 2026-12-20): only started ones are listed.
  const items = all.filter((f) => f.pct !== null);
  if (!items.length) return null;
  return (
    <View testID="focus-chips" className="flex-row flex-wrap items-center gap-3">
      <Highlight size="small">จุดที่ควรเน้นก่อน</Highlight>
      {items.map((f, i) => (
        <NumberChip key={f.label} n={i + 1} label={f.label} value={f.pct === null ? '–' : `${f.pct}%`} />
      ))}
    </View>
  );
}

/** A thin bar with the pass line, e.g. "สอบชุดเต็มล่าสุด 64%" on the ภาค banner. */
export function PassBar({ pct, passPct }: { pct: number | null; passPct: number }) {
  return <KitPassBar pct={pct} passPct={passPct} width={260} />;
}
