import { memo, useState } from 'react';
import { Platform, Pressable, View, type ViewStyle } from 'react-native';

import { Highlight, Text } from '@/components/bee';
import { KruRichText } from '@/components/kru/choices';
import { LessonMarks } from '@/lib/read-mode';
import type { VocabWord } from '@/lib/vocab-hub';

const WEB_SECTION_STYLE: ViewStyle | undefined =
  Platform.OS === 'web'
    ? ({ contentVisibility: 'auto', containIntrinsicSize: 'auto 420px' } as unknown as ViewStyle)
    : undefined;

/** One word group as a quick-read table: number, word, type, short meaning. Striped, two columns from iPad up. */
export const WordTable = memo(function WordTable({
  title,
  words,
  totalCount,
  hide,
  two = false,
}: {
  title: string;
  words: VocabWord[];
  totalCount?: number;
  hide: boolean;
  two?: boolean;
}) {
  const half = two ? Math.ceil(words.length / 2) : words.length;
  const cols = two ? [words.slice(0, half), words.slice(half)] : [words];
  const countLabel = totalCount !== undefined && totalCount > words.length ? `${words.length} / ${totalCount} คำ` : `${words.length} คำ`;
  return (
    <View className="gap-3" style={WEB_SECTION_STYLE} testID="word-table">
      <View className="flex-row items-center gap-3">
        <Highlight size="small">{title}</Highlight>
        <Text variant="small" tone="muted">{countLabel}</Text>
      </View>
      <View className="flex-row gap-6">
        {cols.map((col, c) => (
          <View key={c} className="min-w-0 flex-1">
            {col.map((w, i) => (
              <WordRow key={w.en} w={w} n={c * half + i + 1} stripe={i % 2 === 0} hide={hide} />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
});

const WordRow = memo(function WordRow({ w, n, stripe, hide }: { w: VocabWord; n: number; stripe: boolean; hide: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <Pressable onPress={() => setOpen((x) => !x)} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`${w.en} ${hide ? '' : w.th} ดูประโยคตัวอย่าง`} testID={`vocab-row-${w.en}`} className={`rounded-[8px] px-2 ${stripe ? 'bg-hive-50' : ''}`}>
      <View className="min-h-[42px] flex-row items-center gap-2 py-1">
        <View className="w-9 flex-row items-center gap-1.5">
          <View className={`h-1.5 w-1.5 rounded-full ${w.inLesson ? 'bg-hive-500' : ''}`} />
          <Text variant="caption" tone="muted">{n}</Text>
        </View>
        <Text variant="h4" className="min-w-0 flex-[1.15]">
          {w.en}
          <Text variant="caption" tone="muted">{`  ${w.pos}`}</Text>
        </Text>
        <Text variant="body" className={`min-w-0 flex-1 ${hide && !open ? 'opacity-0' : ''}`}>{w.th}</Text>
      </View>
      {open ? (
        <View className="pb-2.5 pl-11 pr-2" testID={`vocab-ex-${w.en}`}>
          <Text variant="small"><Example text={w.ex} word={w.en} /></Text>
          <Text variant="small" tone="muted">{w.exTh}</Text>
        </View>
      ) : null}
    </Pressable>
  );
});

export interface CardRow {
  id: string;
  front: string;
  back: string;
  notes: string[];
}

/** One lesson's cards as a table: question and answer side by side, stacked on phones. */
export function CardTable({ rows }: { rows: CardRow[] }) {
  // Plain marks: a highlight in every row would be too much yellow for a list.
  return (
    <LessonMarks.Provider value="plain">
    <View testID="card-table">
      <View className="hidden flex-row gap-6 border-b-[1.5px] border-cocoa-900 px-3 pb-2 md:flex">
        <Text variant="small" weight="bold" className="w-7">ข้อ</Text>
        <Text variant="small" weight="bold" className="flex-1">คำถาม</Text>
        <Text variant="small" weight="bold" className="flex-1">คำตอบ</Text>
      </View>
      {rows.map((r, i) => (
        <View key={r.id} className={`flex-row gap-2 rounded-[8px] px-2 py-3 md:gap-6 md:px-3 ${i % 2 ? '' : 'bg-hive-50'}`}>
          <Text variant="body" tone="muted" className="w-7">{i + 1}</Text>
          <View className="min-w-0 flex-1 gap-1 md:flex-row md:gap-6">
            <View className="md:flex-1"><KruRichText text={r.front} variant="h4" /></View>
            <View className="gap-1 md:flex-1">
              <KruRichText text={r.back} />
              {r.notes.map((t) => <KruRichText key={t} text={t} variant="small" className="opacity-80" />)}
            </View>
          </View>
        </View>
      ))}
    </View>
    </LessonMarks.Provider>
  );
}

/** The example sentence with the word (or its -ed/-s form) in bold. */
export function Example({ text, word }: { text: string; word: string }) {
  const low = text.toLowerCase();
  let at = low.indexOf(word.toLowerCase());
  if (at < 0) at = low.indexOf(word.toLowerCase().slice(0, 5));
  if (at < 0) return <>{text}</>;
  let end = at + 1;
  while (end < text.length && /[A-Za-z-]/.test(text[end]!)) end++;
  if (word.includes(' ')) end = Math.max(end, at + word.length);
  return (
    <>
      {text.slice(0, at)}
      <Text variant="small" weight="bold">{text.slice(at, end)}</Text>
      {text.slice(end)}
    </>
  );
}
