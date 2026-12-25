import { router } from 'expo-router';
import { useDeferredValue, useMemo, useState } from 'react';
import { View } from 'react-native';

import { Button, EmptyState, Switch, Text, TextField } from '@/components/bee';
import { StartBox } from '@/components/kru/deck-pick';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { TablePrintRow } from '@/components/kru/print-row';
import { StudyFilter } from '@/components/kru/study-filter';
import { Example, WordTable } from '@/components/kru/study-table';
import { setRound, type StudyCard, useRoundSize } from '@/lib/card-round';
import { VOCAB_GROUPS, type VocabWord } from '@/lib/vocab-hub';

type Word = VocabWord & { id: string; group: string; enLower: string };
const GROUPS = VOCAB_GROUPS.map((g) => ({
  ...g,
  words: g.words.map((w): Word => ({ ...w, id: `v-${g.id}-${w.en}`, group: g.title, enLower: w.en.toLowerCase() })),
}));
const TOTAL = GROUPS.reduce((n, g) => n + g.words.length, 0);

/** Vocabulary: the word table by category, and a round of cards from what the table shows. */
export default function VocabHubPage() {
  const [, setSize] = useRoundSize();
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const deferredQ = useDeferredValue(q);
  const [hide, setHide] = useState(false);
  const shown = useMemo(() => {
    const t = deferredQ.trim().toLowerCase();
    // Exact word first, then words that start with it, then the rest (a search for "rest" shows rest before interest).
    const rank = (w: Word) => (w.enLower === t ? 0 : w.enLower.startsWith(t) ? 1 : 2);
    return GROUPS.filter((g) => !picked.length || picked.includes(g.id))
      .map((g) => (t ? { ...g, words: g.words.filter((w) => w.enLower.includes(t) || w.th.includes(t)).sort((a, b) => rank(a) - rank(b)) } : g))
      .filter((g) => g.words.length);
  }, [picked, deferredQ]);
  const pool = shown.flatMap((g) => g.words);
  const name = deferredQ.trim() ? `คำที่ค้นหา "${deferredQ.trim()}"` : picked.length ? shown.map((g) => g.title).join(', ') : 'คละทุกหมวด';

  const start = (title: string, from: Word[], n: number) => {
    setRound({ title, unit: 'คำ', size: n, pool: from.map(toStudyCard), back: { label: 'กลับตารางคำศัพท์', href: '/kru/vocab' } });
    router.push('/kru/round');
  };

  return (
    <KruPage key="home" testID="kru-vocab">
      <BackLink href="/kru/part?id=a" label="กลับภาค ก." />
      <SectionTitle tight title="คำศัพท์" sub={`${TOTAL.toLocaleString('en-US')} คำ จาก ${GROUPS.length} หมวด`} />
      <View className="gap-5">
        <TextField value={q} onChange={setQ} placeholder="ค้นหาคำศัพท์ เช่น policy หรือ นโยบาย" testID="vocab-search" />
        <StudyFilter
          multi
          label="หมวด"
          testID="vocab-group"
          items={[{ id: 'all', label: 'ทั้งหมด', count: TOTAL }, ...GROUPS.map((g) => ({ id: g.id, label: g.title, count: g.words.length }))]}
          picked={picked.length ? picked : ['all']}
          onPick={(id) => setPicked((p) => (id === 'all' ? [] : p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))}
        />
        {pool.length ? (
          <>
            <StartBox onSize={setSize} total={pool.length} unit="คำ" line={`สุ่มจาก ${pool.length.toLocaleString('en-US')} คำ ${name}`} onStart={(n) => start(name, pool, n)} />
            <View className="flex-row flex-wrap items-center justify-between gap-3">
              <TablePrintRow table={{ kind: 'words', title: 'คำศัพท์ครูผู้ช่วย', groups: shown }} testID="vocab-print" />
              <View className="flex-row items-center gap-2">
                <Text variant="caption" tone="muted">ซ่อนคำแปล</Text>
                <Switch small value={hide} onChange={setHide} accessibilityLabel="ซ่อนคำแปล" testID="vocab-hide" />
              </View>
            </View>
            <Text variant="small" tone="muted">แตะคำเพื่อดูประโยคตัวอย่าง จุดเหลืองคือคำในบทเรียน</Text>
            <View className="gap-8 md:gap-10" testID="vocab-list">
              {shown.map((g) => <WordTable key={g.id} title={g.title} words={g.words} hide={hide} />)}
            </View>
          </>
        ) : (
          <EmptyState kind="no-results" testID="vocab-empty" title="ไม่พบคำนี้" description="ลองสะกดใหม่ หรือค้นด้วยคำแปลภาษาไทย" action={<Button variant="outline" label="ล้างคำค้น" onPress={() => (setQ(''), setPicked([]))} />} />
        )}
      </View>
    </KruPage>
  );
}

function toStudyCard(w: Word): StudyCard {
  return {
    id: w.id,
    tag: w.group,
    front: w.en,
    pos: w.pos,
    back: w.th,
    extra: (
      <View className="items-center gap-1 rounded-[14px] border border-cocoa-200 bg-white px-4 py-3">
        <Text variant="body" className="text-center"><Example text={w.ex} word={w.en} /></Text>
        <Text variant="small" tone="muted" className="text-center">{w.exTh}</Text>
      </View>
    ),
  };
}
