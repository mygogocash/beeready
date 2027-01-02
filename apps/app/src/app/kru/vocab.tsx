import { router } from 'expo-router';
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useWindowDimensions, View } from 'react-native';

import { Button, EmptyState, ErrorState, Loading, Switch, Text, TextField } from '@/components/bee';
import { StartBox } from '@/components/kru/deck-pick';
import { BackLink, KruPage, SectionTitle, TrialGate } from '@/components/kru/page';
import { TablePrintRow } from '@/components/kru/print-row';
import { StudyFilter } from '@/components/kru/study-filter';
import { Example, WordTable } from '@/components/kru/study-table';
import { setRound, type StudyCard, useRoundSize } from '@/lib/card-round';
import { useKruMe } from '@/lib/kru-hooks';
import { getCachedVocabGroups, loadVocabGroups, type VocabGroup, type VocabWord } from '@/lib/vocab-hub';

type Word = VocabWord & { id: string; group: string; enLower: string };
type ProcessedGroup = { id: string; title: string; words: Word[] };

const VOCAB_PAGE_SIZE = 40;

function processGroups(raw: VocabGroup[]): ProcessedGroup[] {
  return raw.map((g) => ({
    ...g,
    words: g.words.map((w): Word => ({ ...w, id: `v-${g.id}-${w.en}`, group: g.title, enLower: w.en.toLowerCase() })),
  }));
}

/** Vocabulary: the word table by category, and a round of cards from what the table shows. */
export default function VocabHubPage() {
  const me = useKruMe();
  if (!me) return <KruPage testID="kru-vocab"><Loading /></KruPage>;
  if (!me.trial.hasAccess) return <KruPage><TrialGate /></KruPage>;
  return <VocabHubContent />;
}

function VocabHubContent() {
  const two = useWindowDimensions().width >= 768;
  const [, setSize] = useRoundSize();
  const [rawGroups, setRawGroups] = useState<VocabGroup[] | null>(() => getCachedVocabGroups());
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [picked, setPicked] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const deferredQ = useDeferredValue(q);
  const [hide, setHide] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(VOCAB_PAGE_SIZE);

  useEffect(() => {
    if (rawGroups) return;
    let cancelled = false;
    setLoadFailed(false);
    loadVocabGroups()
      .then((data) => {
        if (!cancelled) setRawGroups(data);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [rawGroups, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const groups = useMemo(() => (rawGroups ? processGroups(rawGroups) : []), [rawGroups]);
  const total = useMemo(() => groups.reduce((n, g) => n + g.words.length, 0), [groups]);

  useEffect(() => {
    setVisibleLimit(VOCAB_PAGE_SIZE);
  }, [picked, deferredQ]);

  const shown = useMemo(() => {
    const t = deferredQ.trim().toLowerCase();
    // Exact word first, then words that start with it, then the rest (a search for "rest" shows rest before interest).
    const rank = (w: Word) => (w.enLower === t ? 0 : w.enLower.startsWith(t) ? 1 : 2);
    return groups
      .filter((g) => !picked.length || picked.includes(g.id))
      .map((g) => (t ? { ...g, words: g.words.filter((w) => w.enLower.includes(t) || w.th.includes(t)).sort((a, b) => rank(a) - rank(b)) } : g))
      .filter((g) => g.words.length);
  }, [groups, picked, deferredQ]);

  const pool = useMemo(() => shown.flatMap((g) => g.words), [shown]);

  const visibleGroups = useMemo(() => {
    const out: { id: string; title: string; words: Word[]; totalCount: number }[] = [];
    let left = visibleLimit;
    for (const g of shown) {
      if (left <= 0) break;
      if (g.words.length <= left) {
        out.push({ ...g, totalCount: g.words.length });
        left -= g.words.length;
      } else {
        out.push({ ...g, words: g.words.slice(0, left), totalCount: g.words.length });
        left = 0;
      }
    }
    return out;
  }, [shown, visibleLimit]);

  const visibleCount = useMemo(() => visibleGroups.reduce((n, g) => n + g.words.length, 0), [visibleGroups]);
  const remaining = pool.length - visibleCount;

  const filterItems = useMemo(
    () => [{ id: 'all', label: 'ทั้งหมด', count: total }, ...groups.map((g) => ({ id: g.id, label: g.title, count: g.words.length }))],
    [groups, total],
  );

  const name = deferredQ.trim() ? `คำที่ค้นหา "${deferredQ.trim()}"` : picked.length ? shown.map((g) => g.title).join(', ') : 'คละทุกหมวด';

  const start = useCallback(
    (title: string, from: Word[], n: number) => {
      setRound({ title, unit: 'คำ', size: n, pool: from.map(toStudyCard), back: { label: 'กลับตารางคำศัพท์', href: '/kru/vocab' } });
      router.push('/kru/round');
    },
    [],
  );

  if (!rawGroups) {
    return (
      <KruPage key="home" testID="kru-vocab">
        <BackLink href="/kru/part?id=a" label="กลับภาค ก." />
        <SectionTitle tight title="คำศัพท์" />
        {loadFailed ? (
          <ErrorState message="โหลดคลังคำศัพท์ไม่สำเร็จ ลองอีกครั้ง" onRetry={retry} />
        ) : (
          <Loading />
        )}
      </KruPage>
    );
  }

  return (
    <KruPage key="home" testID="kru-vocab">
      <BackLink href="/kru/part?id=a" label="กลับภาค ก." />
      <SectionTitle tight title="คำศัพท์" sub={`${total.toLocaleString('en-US')} คำ จาก ${groups.length} หมวด`} />
      <View className="gap-5">
        <TextField value={q} onChange={setQ} placeholder="ค้นหาคำศัพท์ เช่น policy หรือ นโยบาย" testID="vocab-search" />
        <StudyFilter
          multi
          label="หมวด"
          testID="vocab-group"
          items={filterItems}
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
              {visibleGroups.map((g) => (
                <WordTable key={g.id} title={g.title} words={g.words} totalCount={g.totalCount} hide={hide} two={two} />
              ))}
            </View>
            {remaining > 0 ? (
              <Button
                block
                variant="outline"
                label={`แสดงเพิ่ม (${Math.min(VOCAB_PAGE_SIZE, remaining)} จากอีก ${remaining.toLocaleString('en-US')} คำ)`}
                onPress={() => setVisibleLimit((n) => n + VOCAB_PAGE_SIZE)}
                testID="vocab-more"
              />
            ) : null}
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
