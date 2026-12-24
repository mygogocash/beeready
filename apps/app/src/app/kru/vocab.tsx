import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';

import { Button, Card, Switch, Tabs, Text, TextField } from '@/components/bee';
import { ChevronDown } from '@/components/bee/icons';
import { ListHeader } from '@/components/kru/list-header';
import { BackLink, KruPage } from '@/components/kru/page';
import { VOCAB_GROUPS, type VocabWord } from '@/lib/vocab-hub';

type IndexedVocabWord = VocabWord & { enLower: string };

const PAGE_SIZE = 60;
const INDEXED_GROUPS = VOCAB_GROUPS.map((g) => ({
  ...g,
  words: g.words.map((w): IndexedVocabWord => ({ ...w, enLower: w.en.toLowerCase() })),
}));
const ALL_WORDS: IndexedVocabWord[] = INDEXED_GROUPS.flatMap((g) => g.words);
const TOTAL_WORDS = ALL_WORDS.length;
const GROUP_WORDS = new Map(INDEXED_GROUPS.map((g) => [g.id, g.words]));

/**
 * Vocab hub (L, 2026-12-22): every English word set in one place. The lesson shows the
 * first 20 of each group; this page has the full set, a search box and a hide-meaning switch to self-test.
 */
export default function VocabHubPage() {
  const [group, setGroup] = useState<string>(INDEXED_GROUPS[0]!.id);
  const [q, setQ] = useState('');
  const deferredQ = useDeferredValue(q);
  const [hide, setHide] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);

  useEffect(() => {
    setLimit(PAGE_SIZE);
  }, [group, deferredQ]);

  const query = deferredQ.trim().toLowerCase();
  const words: IndexedVocabWord[] = useMemo(() => {
    if (query) {
      // Exact word first, then words that start with it, then the rest (a search for "rest" shows rest before interest).
      const rank = (w: IndexedVocabWord) => (w.enLower === query ? 0 : w.enLower.startsWith(query) ? 1 : 2);
      return ALL_WORDS
        .filter((w) => w.enLower.includes(query) || w.th.includes(query))
        .sort((a, b) => rank(a) - rank(b));
    }
    return GROUP_WORDS.get(group) ?? [];
  }, [group, query]);

  const shown = words.slice(0, limit);
  const remaining = words.length - shown.length;

  return (
    <KruPage testID="kru-vocab">
      <BackLink href="/kru/lesson?id=a-en-vocab" label="กลับไปบทเรียน" />
      <ListHeader tag="ภาษาอังกฤษ" count={`${TOTAL_WORDS.toLocaleString('en-US')} คำ`} title="คลังคำศัพท์" sub="ศัพท์ที่ออกสอบครูผู้ช่วย แยกเป็นกลุ่ม ค้นหาได้ทั้งอังกฤษและไทย" />
      <TextField value={q} onChange={setQ} placeholder="ค้นหาคำศัพท์ เช่น policy หรือ นโยบาย" testID="vocab-search" />
      {q.trim() ? null : (
        <Tabs testID="vocab-groups" items={INDEXED_GROUPS.map((g) => ({ id: g.id, label: g.title, count: g.words.length }))} value={group} onChange={setGroup} />
      )}
      <View className="flex-row items-center justify-between gap-3">
        <Text variant="small" tone="muted">{query ? `พบ ${words.length} คำ` : 'คำที่มีจุดสีเหลือง อยู่ในบทเรียนแล้ว'}</Text>
        <View className="flex-row items-center gap-2">
          <Text variant="small" weight="medium">ซ่อนคำแปล</Text>
          <Switch value={hide} onChange={setHide} accessibilityLabel="ซ่อนคำแปล" testID="vocab-hide" />
        </View>
      </View>
      <Card tone="white" size="box" className="gap-0 px-0 py-1" testID="vocab-list">
        {shown.map((w, i) => {
          const on = open === w.en;
          return (
            <View key={w.en} className={i ? 'border-t border-cocoa-50' : ''}>
              <Pressable onPress={() => setOpen(on ? null : w.en)} accessibilityRole="button" accessibilityState={{ expanded: on }} accessibilityLabel={`${w.en} ดูประโยคตัวอย่าง`} testID={`vocab-row-${w.en}`} className="flex-row items-center gap-3 px-4 py-3">
                <View className={`h-2 w-2 rounded-full ${w.inLesson ? 'bg-hive-500' : 'bg-transparent'}`} />
                <View className="flex-1 flex-row flex-wrap items-baseline gap-x-2">
                  <Text variant="body" weight="bold">{w.en}</Text>
                  <Text variant="caption" tone="muted">{w.pos}</Text>
                </View>
                <Text variant="body" className={`flex-1 text-right ${hide ? 'opacity-0' : ''}`}>{w.th}</Text>
                <View style={{ transform: [{ rotate: on ? '180deg' : '0deg' }] }}>
                  <ChevronDown size={18} color="#8A5A3B" />
                </View>
              </Pressable>
              {on ? (
                <View className="mx-4 mb-3 gap-1 rounded-[12px] bg-sky-50 px-4 py-3" testID={`vocab-ex-${w.en}`}>
                  <Text variant="body"><Example text={w.ex} word={w.en} /></Text>
                  {hide ? null : <Text variant="small" tone="muted">{w.exTh}</Text>}
                </View>
              ) : null}
            </View>
          );
        })}
      </Card>
      {remaining > 0 ? (
        <Button
          variant="outline"
          label={`แสดงเพิ่ม (เหลืออีก ${remaining} คำ)`}
          onPress={() => setLimit((n) => n + PAGE_SIZE)}
          testID="vocab-load-more"
        />
      ) : null}
    </KruPage>
  );
}

/** The example sentence with the word (or its -ed/-s form) in bold. */
function Example({ text, word }: { text: string; word: string }) {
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
      <Text variant="body" weight="bold">{text.slice(at, end)}</Text>
      {text.slice(end)}
    </>
  );
}
