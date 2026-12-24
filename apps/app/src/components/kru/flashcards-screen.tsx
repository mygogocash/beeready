import {
  type KruCatalog,
  type KruFlashcard,
  type KruMajorId,
  type KruPartId,
  kruMajor,
  kruSubject,
} from '@beeready/shared';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';

import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  FilterBar,
  Highlight,
  Loading,
  Pill,
  Pop,
  ProgressLine,
  Sticker,
  Text,
} from '@/components/bee';
import { DifficultyPill, KruRichText, ReviewCallouts } from '@/components/kru/choices';
import { BackLink, KruPage } from '@/components/kru/page';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { useKruCatalog, useKruData, useKruMe } from '@/lib/kru-hooks';

type PartFilter = 'all' | KruPartId;

function inferPartId(catalog: KruCatalog, subjectId: string): KruPartId | null {
  const s = kruSubject(catalog, subjectId);
  if (s) return s.partId;
  const lower = subjectId.toLowerCase();
  if (lower.startsWith('a-') || lower.startsWith('cat01') || lower.startsWith('cat03')) return 'a';
  if (lower.startsWith('b-') || lower.startsWith('cat04') || lower.startsWith('cat05')) return 'b';
  if (lower.startsWith('c-') || lower.includes('sjt')) return 'c';
  return null;
}

function subjectLabel(catalog: KruCatalog, subjectId: string): string {
  const s = kruSubject(catalog, subjectId);
  if (s) return s.shortTitle;
  const lower = subjectId.toLowerCase();
  if (lower === 'cat01') return 'การคิดวิเคราะห์';
  if (lower === 'cat03') return 'ข้าราชการที่ดี';
  if (lower === 'cat04') return 'วิชาชีพครู';
  if (lower === 'cat05') return 'วิชาเอก';
  return subjectId;
}

function shuffleCards(cards: KruFlashcard[]): KruFlashcard[] {
  const copy = [...cards];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/** Interactive active-recall flashcards screen (/kru/flashcards). */
export function FlashcardsScreen() {
  const touch = useTouchOnly();
  const params = useLocalSearchParams<{ part?: string; subject?: string; topic?: string }>();
  const initialPart: PartFilter =
    params.part === 'a' || params.part === 'b' || params.part === 'c' ? params.part : 'all';

  const me = useKruMe();
  const { catalog } = useKruCatalog();
  const learnerMajorId: KruMajorId | null = me?.profile?.majorId ?? null;
  const learnerMajor = learnerMajorId ? kruMajor(learnerMajorId) : undefined;

  const [partFilter, setPartFilter] = useState<PartFilter>(initialPart);
  const [subjectFilter, setSubjectFilter] = useState<string>(params.subject ?? 'all');
  const [topicFilter, setTopicFilter] = useState<string | null>(params.topic ?? null);
  const [onlyMyMajor, setOnlyMyMajor] = useState(false);
  const [deckOrder, setDeckOrder] = useState<string[] | null>(null);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    setTopicFilter(params.topic ?? null);
  }, [params.topic]);

  const topics = useMemo(() => (topicFilter ? topicFilter.split(',') : null), [topicFilter]);

  const feed = useKruData(() => kruApi.flashcards(), [], { toast: false });
  const allCards = feed.data?.cards ?? [];

  const partCounts = useMemo(() => {
    const counts: Record<PartFilter, number> = { all: allCards.length, a: 0, b: 0, c: 0 };
    for (const c of allCards) {
      const p = inferPartId(catalog, c.subjectId);
      if (p) counts[p] += 1;
    }
    return counts;
  }, [allCards, catalog]);

  const partCards = useMemo(() => {
    if (partFilter === 'all') return allCards;
    return allCards.filter((c) => inferPartId(catalog, c.subjectId) === partFilter);
  }, [allCards, catalog, partFilter]);

  const subjectChips = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of partCards) {
      map.set(c.subjectId, (map.get(c.subjectId) ?? 0) + 1);
    }
    return [
      { id: 'all', label: `ทุกหมวด (${partCards.length})` },
      ...[...map.entries()].map(([id, count]) => ({
        id,
        label: `${subjectLabel(catalog, id)} (${count})`,
      })),
    ];
  }, [partCards, catalog]);

  const hasMyMajorCards = useMemo(
    () => !!learnerMajorId && partCards.some((c) => c.majorId === learnerMajorId),
    [learnerMajorId, partCards],
  );

  const filteredCards = useMemo(() => {
    let list = partCards;
    if (subjectFilter !== 'all') {
      list = list.filter((c) => c.subjectId === subjectFilter);
    }
    if (topics) list = list.filter((c) => !!c.topicId && topics.includes(c.topicId));
    if (onlyMyMajor && learnerMajorId) {
      list = list.filter((c) => c.majorId === learnerMajorId);
    }
    if (!deckOrder) return list;
    const rank = new Map(deckOrder.map((id, i) => [id, i]));
    return [...list].sort((a, b) => (rank.get(a.id) ?? 99999) - (rank.get(b.id) ?? 99999));
  }, [partCards, subjectFilter, topics, onlyMyMajor, learnerMajorId, deckOrder]);

  // Reset cursor and flip state when filter changes.
  useEffect(() => {
    setIndex(0);
    setFlipped(false);
  }, [partFilter, subjectFilter, topicFilter, onlyMyMajor]);

  // Keep index in bounds if data reloads.
  useEffect(() => {
    if (filteredCards.length > 0 && index >= filteredCards.length) {
      setIndex(0);
      setFlipped(false);
    }
  }, [filteredCards.length, index]);

  const currentCard = filteredCards[index] ?? null;
  const total = filteredCards.length;

  const goPrev = useCallback(() => {
    if (total <= 1) return;
    setFlipped(false);
    setIndex((i) => (i - 1 + total) % total);
  }, [total]);

  const goNext = useCallback(() => {
    if (total <= 1) return;
    setFlipped(false);
    setIndex((i) => (i + 1) % total);
  }, [total]);

  const toggleFlip = useCallback(() => {
    setFlipped((f) => !f);
  }, []);

  const handleShuffle = useCallback(() => {
    setDeckOrder(shuffleCards(filteredCards).map((c) => c.id));
    setIndex(0);
    setFlipped(false);
  }, [filteredCards]);

  // Keyboard shortcuts on web: ArrowLeft / ArrowRight navigate, Space flips when not typing/focusing a control.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !currentCard) return;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (
        (e.key === ' ' || e.key === 'Spacebar') &&
        tag !== 'button' &&
        tag !== 'a' &&
        target?.getAttribute('role') !== 'button'
      ) {
        e.preventDefault();
        if (!e.repeat) toggleFlip();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentCard, goPrev, goNext, toggleFlip]);

  const backHref = initialPart === 'all' ? '/kru' : `/kru/part?id=${initialPart}`;
  const backLabel = initialPart === 'all' ? 'กลับหน้าแรก' : `กลับภาค ${initialPart === 'a' ? 'ก.' : initialPart === 'b' ? 'ข.' : 'ค.'}`;

  return (
    <KruPage testID="kru-flashcards">
      <BackLink href={backHref} label={backLabel} />

      <View className="flex-row flex-wrap items-end justify-between gap-4">
        <View className="min-w-[220px] flex-1 gap-2">
          <View className="flex-row flex-wrap items-center gap-2">
            <Highlight size="small">แฟลชการ์ด</Highlight>
            {feed.data ? (
              <Pill tone="cream" testID="flashcards-source-pill">
                <Text variant="caption" weight="bold">
                  {`${feed.data.total} ใบ`}
                </Text>
              </Pill>
            ) : null}
          </View>
          <Text variant="h1">ทบทวนเร็วแบบพลิกการ์ด</Text>
          <Text variant="small" tone="muted">
            แตะที่การ์ดเพื่อพลิกดูคำตอบ อ้างอิงกฎหมาย และข้อควรจำ
          </Text>
        </View>
        {total > 1 ? (
          <Button
            variant="outline"
            size="sm"
            label="สลับการ์ด"
            onPress={handleShuffle}
            testID="flashcard-shuffle"
          />
        ) : null}
      </View>

      {allCards.length > 0 ? (
        <View className="gap-3">
          <FilterBar
            testID="flashcards-part-filter"
            items={[
              { id: 'all', label: `ทั้งหมด (${partCounts.all})` },
              { id: 'a', label: `ภาค ก. (${partCounts.a})` },
              { id: 'b', label: `ภาค ข. (${partCounts.b})` },
              { id: 'c', label: `ภาค ค. (${partCounts.c})` },
            ]}
            value={partFilter}
            onChange={(next) => {
              setPartFilter(next as PartFilter);
              setSubjectFilter('all');
              setTopicFilter(null);
              setOnlyMyMajor(false);
            }}
          />
          {subjectChips.length > 2 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerClassName="flex-row gap-2 pb-1"
            >
              {subjectChips.map((chip) => {
                const active = subjectFilter === chip.id;
                return (
                  <Pressable
                    key={chip.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setSubjectFilter(chip.id);
                      setTopicFilter(null);
                    }}
                    testID={`flashcards-subject-${chip.id}`}
                    className={`min-h-[44px] justify-center rounded-full border px-4 py-2 ${
                      active ? 'border-sky-700 bg-sky-100' : 'border-cocoa-200 bg-white active:bg-hive-100'
                    }`}
                  >
                    <Text variant="small" weight={active ? 'bold' : 'regular'}>
                      {chip.label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}
          {hasMyMajorCards && learnerMajor ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: onlyMyMajor }}
              onPress={() => setOnlyMyMajor((v) => !v)}
              testID="flashcards-my-major-toggle"
              className={`min-h-[44px] self-start justify-center rounded-full border px-4 py-2 ${
                onlyMyMajor ? 'border-sky-700 bg-sky-100' : 'border-cocoa-900 bg-hive-50'
              }`}
            >
              <Text variant="small" weight={onlyMyMajor ? 'bold' : 'medium'}>
                {`★ เฉพาะวิชาเอก: ${learnerMajor.shortTitle}`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {feed.loading && !feed.data ? <Loading /> : null}
      {feed.error && !feed.data ? (
        <ErrorState
          message={errorMessage(feed.error, 'โหลดแฟลชการ์ดไม่สำเร็จ ลองอีกครั้ง')}
          onRetry={feed.reload}
        />
      ) : null}

      {feed.data && total === 0 ? (
        <EmptyState
          testID="flashcards-empty"
          art={<Sticker name="bee-sleepy" size={120} />}
          title={allCards.length === 0 ? 'ยังไม่มีแฟลชการ์ด' : 'ยังไม่มีแฟลชการ์ดในหมวดนี้'}
          description={
            allCards.length === 0
              ? 'แฟลชการ์ดสรุปหลักการสำคัญจะพร้อมให้ทบทวนเร็ว ๆ นี้'
              : 'ลองเลือกหมวดอื่น หรือแสดงการ์ดทั้งหมด'
          }
          action={
            allCards.length === 0 ? (
              <Button href="/kru/part?id=a" variant="honey" label="ไปฝึกทำข้อสอบ ภาค ก." />
            ) : (
              <Button
                variant="honey"
                label="แสดงทั้งหมด"
                onPress={() => {
                  setPartFilter('all');
                  setSubjectFilter('all');
                  setTopicFilter(null);
                  setOnlyMyMajor(false);
                }}
              />
            )
          }
        />
      ) : null}

      {currentCard ? (
        <View className="mx-auto w-full max-w-[760px] gap-5">
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <Text variant="small" weight="bold" testID="flashcards-progress">
                {`ใบที่ ${index + 1} / ${total}`}
              </Text>
              <Text variant="caption" tone="muted">
                {flipped ? 'ด้านหลัง · คำตอบ' : 'ด้านหน้า · คำถาม'}
              </Text>
            </View>
            <ProgressLine
              pct={Math.round(((index + 1) / total) * 100)}
              tone="sky"
              label="ความคืบหน้าแฟลชการ์ด"
            />
          </View>

          <Pressable
            testID="flashcard-card"
            accessibilityRole="button"
            accessibilityLabel={
              flipped
                ? `คำตอบ: ${currentCard.back}. กดเพื่อกลับไปดูคำถาม`
                : `คำถาม: ${currentCard.front}. กดเพื่อพลิกดูคำตอบ`
            }
            accessibilityHint="แตะหรือกด Space หรือ Enter เพื่อพลิกการ์ด"
            onPress={toggleFlip}
            {...(Platform.OS === 'web'
              ? ({
                  onKeyDown: (e: KeyboardEvent) => {
                    if (e.key === ' ' || e.key === 'Spacebar' || e.key === 'Enter') {
                      e.preventDefault();
                      if (!e.repeat) toggleFlip();
                    }
                  },
                } as object)
              : {})}
            className="w-full"
          >
            <Pop trigger={flipped}>
              <Card
                tone={flipped ? 'cream' : 'white'}
                size="panel"
                shadow
                outline
                className="min-h-[300px] justify-between gap-6 md:min-h-[340px]"
              >
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <View className="flex-row flex-wrap items-center gap-2">
                    <Highlight size="small" tone={flipped ? 'white' : 'honey'}>
                      {flipped ? 'คำตอบ' : subjectLabel(catalog, currentCard.subjectId)}
                    </Highlight>
                    {currentCard.majorId ? (
                      <Pill tone="white">
                        <Text variant="caption" weight="medium">
                          {kruMajor(currentCard.majorId)?.shortTitle ?? currentCard.majorId}
                        </Text>
                      </Pill>
                    ) : null}
                  </View>
                  <DifficultyPill difficulty={currentCard.difficulty} testID="flashcard-difficulty" />
                </View>

                <View className="flex-1 justify-center gap-4">
                  {flipped ? (
                    <>
                      <KruRichText text={currentCard.back} variant="lead" testID="flashcard-back-text" />
                      <ReviewCallouts
                        refRule={currentCard.refRule}
                        trapNote={currentCard.trapNote}
                        idPrefix={`fc-${currentCard.id}`}
                      />
                    </>
                  ) : (
                    <KruRichText text={currentCard.front} variant="h3" testID="flashcard-front-text" />
                  )}
                </View>

                <View className="flex-row flex-wrap items-center justify-between gap-2 border-t border-cocoa-200 pt-3">
                  <Text variant="caption" tone="muted">
                    {flipped ? 'แตะเพื่อกลับไปดูคำถาม' : 'แตะหรือกด Space เพื่อดูคำตอบ'}
                  </Text>
                  {currentCard.tags?.length ? (
                    <View className="flex-row flex-wrap gap-1.5">
                      {currentCard.tags.slice(0, 3).map((tag) => (
                        <Pill key={tag} tone="white">
                          <Text variant="caption" tone="muted">
                            {`#${tag}`}
                          </Text>
                        </Pill>
                      ))}
                    </View>
                  ) : null}
                </View>
              </Card>
            </Pop>
          </Pressable>

          <View className="flex-row flex-wrap items-center justify-between gap-3">
            <Button
              variant="outline"
              label="ก่อนหน้า"
              onPress={goPrev}
              disabled={total <= 1}
              testID="flashcard-prev"
            />
            <Button
              variant={flipped ? 'outline' : 'honey'}
              label={flipped ? 'กลับด้านหน้า' : 'พลิกดูคำตอบ'}
              onPress={toggleFlip}
              testID="flashcard-flip"
            />
            <Button
              variant="dark"
              label="ถัดไป"
              onPress={goNext}
              disabled={total <= 1}
              testID="flashcard-next"
            />
          </View>
          {/* Keyboard keys mean nothing on a phone (the app, or a touch screen on the web). */}
          {Platform.OS === 'web' && !touch ? (
            <Text variant="caption" tone="muted" className="text-center">
              คีย์ลัดบนคอมพิวเตอร์: Space / Enter พลิกการ์ด · ← / → เปลี่ยนใบ
            </Text>
          ) : null}
        </View>
      ) : null}
    </KruPage>
  );
}

/** A touch-only screen (phone or tablet without a mouse); read after mount so the static page matches. */
function useTouchOnly(): boolean {
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') setTouch(window.matchMedia('(hover: none)').matches);
  }, []);
  return touch;
}
