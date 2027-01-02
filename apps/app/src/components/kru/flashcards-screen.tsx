import { type KruFlashcard, type KruPartId, kruMajor, kruPart, lessonsOf } from '@beeready/shared';
import { type Href, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Button, Card, EmptyState, ErrorState, Loading, Sticker, Text, TextField, TextLink } from '@/components/bee';
import { ReviewCallouts } from '@/components/kru/choices';
import { DeckTile, StartBox } from '@/components/kru/deck-pick';
import { BackLink, KruPage, SectionTitle, TrialGate } from '@/components/kru/page';
import { TablePrintRow } from '@/components/kru/print-row';
import { StudyFilter } from '@/components/kru/study-filter';
import { CardTable } from '@/components/kru/study-table';
import { type Round, setRound, type StudyCard, useRoundSize } from '@/lib/card-round';
import { errorMessage, kruApi, paidOnly } from '@/lib/kru-api';
import { useKruCatalog, useKruData, useKruMe } from '@/lib/kru-hooks';

interface Deck {
  id: string;
  title: string;
  subjectId: string;
  cards: KruFlashcard[];
}

/** Flashcards of one ภาค: mix all lessons or pick some; a lesson's tile (?lesson=) opens its own cards as a table. */
export function FlashcardsScreen() {
  const params = useLocalSearchParams<{ part?: string; subject?: string; lesson?: string; from?: string }>();
  const { catalog } = useKruCatalog();
  const me = useKruMe();
  const partId: KruPartId = params.part === 'b' || params.part === 'c' ? params.part : 'a';
  const part = kruPart(catalog, partId)!;
  const majorId = me?.profile?.majorId ?? null;
  const [subject, setSubject] = useState(params.subject ?? 'all');
  const [picked, setPicked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [size, setSize] = useRoundSize();
  // Omit server majorId filter: resolveFlashcards requires an exact majorId match and would drop shared Part B cards without one.
  const lessonFilter = params.lesson && !params.lesson.startsWith('rest-') ? params.lesson : undefined;
  const feed = useKruData(
    () =>
      kruApi.flashcards({
        partId,
        ...(lessonFilter ? { lessonId: lessonFilter } : {}),
      }),
    [partId, lessonFilter],
    { toast: false },
  );

  const name = (id: string) => part.subjects.find((s) => s.id === id)?.shortTitle ?? '';
  const decks: Deck[] = useMemo(() => {
    // A learner sits one วิชาเอก only: cards of the other majors never show once it is picked.
    const cards = (feed.data?.cards ?? []).filter((c) => c.subjectId.startsWith(`${partId}-`) && (!c.majorId || !majorId || c.majorId === majorId));
    const out: Deck[] = [];
    const used = new Set<string>();
    for (const l of lessonsOf(catalog, partId).sort((a, b) => a.order - b.order)) {
      if (l.tier) continue;
      // A card names its lesson; older cards only name a topic, and sit in the first lesson that has it.
      const own = cards.filter((c) => !used.has(c.id) && (c.tags?.some((t) => t.startsWith('lesson:')) ? c.tags.includes(`lesson:${l.id}`) : !!c.topicId && l.topicIds.includes(c.topicId)));
      own.forEach((c) => used.add(c.id));
      if (own.length) out.push({ id: l.id, title: l.title, subjectId: l.subjectId, cards: own });
    }
    for (const s of part.subjects) {
      const rest = cards.filter((c) => c.subjectId === s.id && !used.has(c.id));
      if (rest.length) out.push({ id: `rest-${s.id}`, title: `หลักสำคัญ${s.shortTitle}`, subjectId: s.id, cards: rest });
    }
    return out;
  }, [feed.data, catalog, partId, part, majorId]);

  const start = (title: string, pool: KruFlashcard[], back: Round['back'], next?: Round['next'], n = Number(size)) => {
    setRound({ title, unit: 'ใบ', size: n, back, next, pool: pool.map((c) => toStudyCard(c, c.majorId ? (kruMajor(c.majorId)?.shortTitle ?? '') : name(c.subjectId))) });
    router.push('/kru/round');
  };

  const state = feed.loading && !feed.data ? <Loading /> : feed.error && !feed.data ? <ErrorState message={errorMessage(feed.error, 'โหลดแฟลชการ์ดไม่สำเร็จ ลองอีกครั้ง')} onRetry={feed.reload} /> : null;
  const home = `/kru/flashcards?part=${partId}` as const;
  // ภาค ข cards are for paid plans only (the server refuses them to the trial).
  if (paidOnly(feed.error) && !feed.data) return <KruPage><BackLink href={`/kru/part?id=${partId}`} label="กลับ" /><TrialGate paidPart /></KruPage>;

  if (params.lesson) {
    const at = decks.findIndex((d) => d.id === params.lesson);
    const deck = decks[at];
    const [before, after] = [decks[at - 1], at < 0 ? undefined : decks[at + 1]];
    // Back goes to where the learner came from: the lesson page, or the flashcards page with the same subject picked.
    const fromLesson = params.from === 'lesson' && !!deck && !deck.id.startsWith('rest-');
    const summary = (d: Deck) => `${home}&lesson=${d.id}${params.subject ? `&subject=${params.subject}` : ''}`;
    const go = (n?: number) => deck && start(`สรุปบท ${deck.title}`, deck.cards, { label: 'กลับสรุปบทนี้', href: summary(deck) }, after ? { label: `บทถัดไป: ${after.title}`, href: summary(after) } : undefined, n);
    const rows = deck?.cards.map((c) => ({ id: c.id, front: cleanFront(c.front), back: cleanBack(c.back), notes: [c.trapNote ? `จุดระวัง: ${c.trapNote}` : '', c.refRule ?? ''].filter(Boolean) }));
    return (
      <KruPage key="set" testID="kru-flashcards">
        {fromLesson ? <BackLink href={`/kru/lesson?id=${deck.id}`} label="กลับบทเรียน" /> : <BackLink href={params.subject ? `${home}&subject=${params.subject}` : home} label="กลับแฟลชการ์ด" />}
        {deck && rows ? (
          <>
            <SectionTitle tight title={`สรุปบท ${deck.title}`} sub={`อ่าน ${deck.cards.length} ข้อนี้ก่อน แล้วฝึกจำด้วยการ์ดชุดเดียวกัน`} />
            <StartBox onSize={setSize} total={deck.cards.length} unit="ใบ" line={`สุ่มจากบท ${deck.title}`} onStart={go} />
            <View className="flex-row flex-wrap items-center justify-between gap-3">
              <TablePrintRow table={{ kind: 'cards', title: deck.title, rows }} testID="cards-print" />
              {deck.id.startsWith('rest-') ? null : <Button variant="outline" size="xs" label="เปิดบทเรียนเต็ม" href={`/kru/lesson?id=${deck.id}`} testID="set-lesson" />}
            </View>
            <CardTable rows={rows} />
            <Card tone="cream" size="box" className="items-center gap-4 md:flex-row md:justify-between" testID="set-end">
              <Text variant="h4" className="md:flex-1">อ่านจบแล้ว ลองจำด้วยการ์ดเลย</Text>
              <Button label={`ฝึก ${Math.min(Number(size), deck.cards.length)} ใบ`} onPress={() => go()} testID="set-end-start" className="min-w-[132px] self-center" />
            </Card>
            <View className="flex-row justify-between gap-4">
              <View className="flex-1 items-start">{before ? <TextLink label={`บทก่อน: ${before.title}`} href={summary(before) as Href} testID="set-before" /> : null}</View>
              <View className="flex-1 items-end">{after ? <TextLink label={`บทถัดไป: ${after.title}`} href={summary(after) as Href} testID="set-after" /> : null}</View>
            </View>
          </>
        ) : (
          state ?? <EmptyState testID="set-empty" art={<Sticker name="bee-sleepy" size={120} />} title="บทนี้ยังไม่มีแฟลชการ์ด" description="เลือกบทอื่นได้เลย" action={<Button label="ดูแฟลชการ์ดทั้งหมด" href={home} />} />
        )}
      </KruPage>
    );
  }

  const inSubject = decks.filter((d) => subject === 'all' || d.subjectId === subject);
  const q = query.trim().toLowerCase();
  const shown = inSubject.filter((d) => !q || d.title.toLowerCase().includes(q));
  const mine = picked.length ? inSubject.filter((d) => picked.includes(d.id)) : inSubject;
  const pool = mine.flatMap((d) => d.cards);
  const all = subject === 'all' ? 'คละทุกบท' : `คละทุกบท${name(subject)}`;
  const from = picked.length ? mine.map((d) => d.title).join(', ') : all;

  const here = { label: 'กลับแฟลชการ์ด', href: home };

  return (
    <KruPage key="home" testID="kru-flashcards">
      <BackLink href={`/kru/part?id=${partId}`} label={`กลับ${part.title}`} />
      <SectionTitle tight title="แฟลชการ์ด" sub={feed.data ? `${part.title} มี ${sum(decks).toLocaleString('en-US')} ใบ จาก ${decks.length} บท` : part.title} />
      {state}
      {feed.data && !decks.length ? (
        <EmptyState
          testID="flashcards-empty"
          art={<Sticker name="bee-sleepy" size={120} />}
          title="ภาคนี้ยังไม่มีแฟลชการ์ด"
          description="อ่านบทเรียนก่อนได้เลย"
          action={<Button label="ไปที่บทเรียน" href={`/kru/lessons?part=${partId}`} />}
        />
      ) : null}
      {decks.length ? (
        <View className="gap-5">
          <TextField value={query} onChange={setQuery} placeholder="ค้นหาชื่อบท" accessibilityLabel="ค้นหาบท" testID="flashcards-search" />
          <StudyFilter
            label="วิชา"
            testID="flashcards-subject"
            items={[{ id: 'all', label: 'ทั้งหมด', count: decks.length }, ...part.subjects.map((s) => ({ id: s.id as string, label: s.shortTitle, count: decks.filter((d) => d.subjectId === s.id).length }))]}
            picked={[subject]}
            onPick={(id) => {
              setSubject(id);
              setPicked([]);
            }}
          />
          {pool.length ? (
            <StartBox
              onSize={setSize}
              total={pool.length}
              unit="ใบ"
              line={picked.length ? `สุ่มจาก ${mine.length} บทที่เลือก` : `สุ่มจากทุกบท${subject === 'all' ? '' : name(subject)}`}
              onStart={(n) => start(from, pool, here, undefined, n)}
              scope={{
                all: 'คละทุกบท',
                picked,
                onPick: setPicked,
                groups: part.subjects
                  .map((s) => ({ title: s.shortTitle, items: inSubject.filter((d) => d.subjectId === s.id).map((d) => ({ id: d.id, label: d.title, count: d.cards.length })) }))
                  .filter((g) => g.items.length),
              }}
            />
          ) : null}
          <View className="mt-3 gap-4">
            <View className="gap-1">
              <Text variant="h3">สรุปทีละบท</Text>
              <Text variant="body">แตะบทเพื่ออ่านสรุปคำถามและคำตอบ แล้วฝึกด้วยการ์ดของบทนั้น</Text>
            </View>
            {shown.length ? (
              <View className="flex-row flex-wrap gap-3 md:gap-6">
                {shown.map((d) => (
                  <DeckTile key={d.id} testID={`deck-${d.id}`} kicker={name(d.subjectId)} title={d.title} unit="ใบ" count={d.cards.length} href={`${home}&lesson=${d.id}${subject === 'all' ? '' : `&subject=${subject}`}`} />
                ))}
              </View>
            ) : (
              <EmptyState kind="no-results" testID="decks-none" title="ไม่พบบทนี้" description="ลองคำค้นอื่น หรือเลือกวิชาอื่น" action={<Button variant="outline" size="sm" label="ล้างคำค้น" onPress={() => (setQuery(''), setSubject('all'))} />} />
            )}
          </View>
        </View>
      ) : null}
    </KruPage>
  );
}

const sum = (decks: Deck[]) => decks.reduce((n, d) => n + d.cards.length, 0);

function toStudyCard(c: KruFlashcard, tag: string): StudyCard {
  return { id: c.id, tag, front: cleanFront(c.front), back: cleanBack(c.back), extra: c.refRule || c.trapNote ? <ReviewCallouts refRule={c.refRule} trapNote={c.trapNote} idPrefix={`fc-${c.id}`} /> : undefined };
}

/** "[PreStudy 00 — ...] สรุปแก่นของ: 1. X" -> "X": the import's file name, number and lead-in are not for learners. */
const cleanFront = (t: string) => t.replace(/^\s*\[[^\]]*\]\s*/, '').replace(/^(สรุปแก่นของ|อธิบายหลักสำคัญของ):\s*/, '').replace(/^\d{1,2}\.\s+/, '');

/** Drops the import's leftover code marks and single stars; **bold** stays (KruRichText draws it). */
const cleanBack = (t: string) => t.replace(/`/g, '').replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1$2');
