import { useEffect, useState } from 'react';
import { Animated, View } from 'react-native';

import { useGrow, webTransition } from './motion';
import { Text } from './text';
import { PASS_PCT_DEFAULT, color } from './tokens';

/**
 * Bars and the score chart.
 * - MeterBar: "ความเข้าใจ 80%" on lesson cards (honey fill, cocoa outline, cream track).
 * - PassBar: a score against the pass line (ภาค banner, results per topic): sky marker at 60%.
 * - ProgressLine: thin line (answered / total, reading progress).
 * - ScoreColumns: the dark analysis block's columns against the dashed sky 60% line.
 */
const clamp = (n: number) => Math.max(0, Math.min(100, n));

/**
 * What a progressbar needs on the web and on native: a role, a name, and the value (the aria-value*
 * props are the ones react-native-web passes on; an unassessed score has no value, not zero).
 */
function barProps(pct: number | null, label: string) {
  return {
    accessibilityRole: 'progressbar' as const,
    accessibilityLabel: label,
    accessibilityValue: pct === null ? { min: 0, max: 100 } : { min: 0, max: 100, now: pct },
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': pct ?? undefined,
  };
}

export function MeterBar({ pct, label = 'ความเข้าใจ', emptyText = 'ยังไม่ประเมิน' }: { pct: number | null; label?: string; emptyText?: string }) {
  return (
    <View className="gap-1.5" {...barProps(pct, label)}>
      <View className="flex-row items-center justify-between gap-2">
        <Text variant="caption">{label}</Text>
        <Text variant="caption" weight="bold">
          {pct === null ? emptyText : `${pct}%`}
        </Text>
      </View>
      <View className="h-3 overflow-hidden rounded-full border-[1.5px] border-cocoa-900 bg-hive-200">
        <View style={[{ width: `${clamp(pct ?? 0)}%` }, webTransition('width', 500)]} className="h-full bg-hive-500" />
      </View>
    </View>
  );
}

export function PassBar({
  pct,
  passPct = PASS_PCT_DEFAULT,
  tone = 'light',
  fill,
  width,
  showLabel = true,
  label = 'คะแนนเทียบเกณฑ์ผ่าน',
}: {
  pct: number | null;
  passPct?: number;
  /** light = on cream/white cards; dark = on the cocoa block. */
  tone?: 'light' | 'dark';
  /** Bar colour; default cocoa (light) or white (dark), honey when below the line on dark. */
  fill?: string;
  width?: number;
  showLabel?: boolean;
  /** The accessible name: what is measured (the threshold text beside it is not the score). */
  label?: string;
}) {
  const below = pct !== null && pct < passPct;
  // The fill grows in from empty once, shortly after the bar shows (its width already eases).
  const [grown, setGrown] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGrown(true), 250);
    return () => clearTimeout(t);
  }, []);
  const barFill = fill ?? (tone === 'dark' ? (below ? color.honey : color.white) : color.cocoa);
  return (
    <View style={width ? { width: '100%', maxWidth: width } : undefined} className="gap-1" {...barProps(pct, label)}>
      <View className={`h-3 rounded-full border-[1.5px] ${tone === 'dark' ? 'border-white/60 bg-transparent' : 'border-cocoa-900 bg-white'}`}>
        <View style={{ width: `${grown ? clamp(pct ?? 0) : 0}%`, backgroundColor: barFill, ...webTransition('width', 900) }} className="h-full rounded-full" />
        <View style={{ left: `${passPct}%`, backgroundColor: color.sky }} className="absolute -bottom-1.5 -top-1.5 w-[3px] rounded" />
      </View>
      {showLabel ? (
        <Text variant="caption" tone={tone === 'dark' ? 'white70' : 'muted'} style={{ marginLeft: `${Math.max(0, passPct - 12)}%` }}>
          เกณฑ์ผ่าน {passPct}%
        </Text>
      ) : null}
    </View>
  );
}

export function ProgressLine({ pct, tone = 'cocoa', testID, label = 'ความคืบหน้า' }: { pct: number; tone?: 'cocoa' | 'sky'; testID?: string; label?: string }) {
  return (
    <View testID={testID} className="h-1.5 overflow-hidden rounded-full bg-cocoa-200" {...barProps(pct, label)}>
      <View style={[{ width: `${clamp(pct)}%` }, webTransition('width', 400)]} className={`h-full rounded-full ${tone === 'sky' ? 'bg-sky-500' : 'bg-cocoa-900'}`} />
    </View>
  );
}

export type ColumnStatus = 'pass' | 'near' | 'focus' | 'none';
export type Column = {
  label: string;
  pct: number | null;
  status: ColumnStatus;
  statusText: string;
  /** Optional per-subject pass line override (#45). */
  passPct?: number;
  /** Optional points below the pass line (#45). */
  gap?: number | null;
  testID?: string;
};

const COLUMN_H = 160;

/** Columns on the cocoa block: white fill when fine, honey when it needs focus, sky dashed pass line. */
export function ScoreColumns({ columns, passPct = PASS_PCT_DEFAULT }: { columns: Column[]; passPct?: number }) {
  // Columns grow up from the floor once when the block opens (Apple-style purposeful motion).
  const grow = useGrow(250);
  const hasCustomPass = columns.some((c) => typeof c.passPct === 'number' && c.passPct !== passPct);
  return (
    <View className="gap-2">
      <View className="flex-row justify-around gap-2 md:gap-6">
        {columns.map((c) => {
          const fill = c.pct === null ? 0 : Math.max(2, clamp(c.pct));
          const focus = c.status === 'focus' || c.status === 'near';
          const colPass = c.passPct ?? passPct;
          const showGap = typeof c.gap === 'number' && c.gap > 0 && c.pct !== null;
          return (
            <View key={c.label} testID={c.testID} className="min-w-0 flex-1 items-center gap-1 md:max-w-[140px]">
              <View style={{ height: COLUMN_H }} className="w-12 justify-end overflow-visible rounded-[12px] border border-white/70 md:w-14">
                <View className="h-full w-full justify-end overflow-hidden rounded-[11px]">
                  {/* Animated.View takes no className (NativeWind doesn't wrap it), so the colour goes in style. */}
                  <Animated.View style={{ height: grow.interpolate({ inputRange: [0, 1], outputRange: ['0%', `${fill}%`] }), backgroundColor: focus ? color.honey : color.white }} />
                </View>
                {hasCustomPass ? (
                  <View
                    pointerEvents="none"
                    style={{
                      position: 'absolute',
                      left: -6,
                      right: -6,
                      top: COLUMN_H * (1 - clamp(colPass) / 100),
                      borderTopWidth: 3,
                      borderStyle: 'dashed',
                      borderColor: color.sky,
                    }}
                  />
                ) : null}
              </View>
              <Text variant="h3" tone="white" className="mt-2">
                {c.pct === null ? '–' : `${c.pct}%`}
              </Text>
              <Text variant="small" tone="white" className="text-center">
                {c.label}
              </Text>
              {hasCustomPass ? (
                <Text variant="caption" tone="sky" style={{ color: color.sky }}>
                  เกณฑ์ผ่าน {colPass}%
                </Text>
              ) : null}
              {focus && c.status === 'focus' ? (
                <View className="rounded-[6px] bg-hive-500 px-1.5">
                  <Text variant="caption" weight="medium">
                    {c.statusText}
                  </Text>
                </View>
              ) : (
                <Text variant="caption" tone="white70">
                  {c.statusText}
                </Text>
              )}
              {showGap ? (
                <Text variant="caption" tone="white70">
                  อีก {c.gap} คะแนน
                </Text>
              ) : null}
            </View>
          );
        })}
      </View>
      {/* The pass line across every column when all share one threshold. */}
      {hasCustomPass ? null : (
        <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: COLUMN_H * (1 - passPct / 100) }}>
          <View style={{ borderTopWidth: 3, borderStyle: 'dashed', borderColor: color.sky }} />
          <Text variant="caption" tone="sky" style={{ color: color.sky, position: 'absolute', left: 0, top: -24, backgroundColor: color.cocoa, paddingRight: 6, borderRadius: 4 }}>
            เกณฑ์ผ่าน {passPct}%
          </Text>
        </View>
      )}
    </View>
  );
}
