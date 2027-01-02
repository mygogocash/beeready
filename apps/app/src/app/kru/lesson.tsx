import { funnel } from '@/lib/funnel';
import { type KruQuizResponse, type LessonBlock, type LessonSource, LESSON_QUIZ_SIZE, isSafeExternalHttpUrl, kruLesson, kruSet, lessonOutline, lessonSetsOf } from '@beeready/shared';
import { useLocalSearchParams } from 'expo-router';
import { type ReactNode, Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Linking, Platform, Pressable, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { ArrowRight, Icon } from '@/components/bee/icons';
import { SaveButton } from '@/components/kru/save-button';
import { Button, Byline, Card, InView, LessonBanner, STICKERS, Loading, NumberDot, ErrorState, Sticker, Text, color } from '@/components/bee';
import { Fx, FxStyle, Sparks } from '@/components/free/motion';

const STICKY: ViewStyle = Platform.OS === 'web' ? ({ position: 'sticky', top: 0, zIndex: 5 } as unknown as ViewStyle) : {};
import { KruRichText, MathText, QuizRow } from '@/components/kru/choices';
import { TrickBlock } from '@/components/kru/trick';
import { Diagram } from '@/components/kru/diagram';
import { keepEquations } from '@/components/kru/equation';
import { LessonSettings } from '@/components/kru/print-row';
import { BackLink, KruPage, TrialGate } from '@/components/kru/page';
import { showTabBar } from '@/components/kru/tab-bar';
import { VOCAB_TOTAL } from '@/lib/vocab-count';
import { ApiError } from '@/lib/api';

const LessonInk = lazy(() => import('@/components/kru/ink').then((m) => ({ default: m.LessonInk })));
import { kruApi, loadErrorMessage, needsSignIn, newClientId, paidOnly, trialEnded } from '@/lib/kru-api';
import { useCaptureGuard } from '@/lib/capture-guard';
import { toastError } from '@/lib/kru-toast';
import { LessonMarks, useReadMode } from '@/lib/read-mode';
import { refreshKruMe, useKruCatalog, useKruData, useKruMe, useKruMeFailed, useKruOwnedData } from '@/lib/kru-hooks';

/** "3. หัวข้อ" -> "หัวข้อ": the round badge beside it already counts. */
const noNumber = (t: string) => t.replace(/^\s*\d{1,2}[.)]\s+/, '');

/** Long cells on a phone: one row = one drop-down, so the page shows the names first and the reading on a tap. */
function Fold({ head, open: start = false, children }: { head: string; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(start);
  return (
    <View className="border-b border-cocoa-200">
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} onPress={() => setOpen((x) => !x)} className="min-h-[52px] flex-row items-center gap-3 py-3">
        <MathText weight="bold" className="flex-1" text={head} />
        <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
          <Icon name="chevron-down" size={20} color={color.ink} />
        </View>
      </Pressable>
      {open ? <View className="gap-2.5 pb-4">{children}</View> : null}
    </View>
  );
}

function LessonTable({ header, rows }: { header: string[]; rows: string[][] }) {
  const wide = useWindowDimensions().width >= 768;
  const long = rows.some((r) => r.some((c) => c.length > 40));
  if (wide || !long)
    return (
      <View testID="lesson-table">
        <View className="flex-row border-b border-cocoa-900">
          {header.map((h) => (
            <View key={h} className="min-w-0 flex-1 p-2.5">
              <MathText variant="small" tone="muted" text={h} />
            </View>
          ))}
        </View>
        {rows.map((r, i) => (
          <View key={i} className="flex-row border-b border-cocoa-200">
            {r.map((cell, j) => (
              <View key={j} className="min-w-0 flex-1 p-2.5">
                <KruRichText variant="small" text={cell} stroke={false} />
              </View>
            ))}
          </View>
        ))}
      </View>
    );
  return (
    <View className="border-t border-cocoa-900" testID="lesson-table">
      {rows.map((r, i) => (
        <Fold key={i} head={(r[0] ?? '').replace(/\*\*/g, '')} open={i === 0}>
          {r.slice(1).map((cell, j) => (
            <View key={j} className="gap-0.5">
              <MathText variant="caption" tone="muted" text={header[j + 1] ?? ''} />
              <KruRichText text={cell} stroke={false} />
            </View>
          ))}
        </Fold>
      ))}
    </View>
  );
}

/** Lists written one item at a time become one list, so their drop-downs sit together. */
function joinLists(blocks: LessonBlock[]): LessonBlock[] {
  const out: LessonBlock[] = [];
  for (const b of blocks) {
    const last = out[out.length - 1];
    if (b.type === 'list' && last?.type === 'list' && [...last.items, ...b.items].every(longItem)) out[out.length - 1] = { ...last, items: [...last.items, ...b.items] };
    else out.push(b);
  }
  return out;
}

/** "**1. name (English)**: a long explanation" -> its name and the rest; null for any other list item. */
function longItem(item: string): { head: string; body: string } | null {
  const m = /^\s*\*\*(.+?)\*\*\s*[:：]\s*([\s\S]+)$/.exec(item);
  return m && m[2]!.length > 60 ? { head: m[1]!, body: m[2]! } : null;
}

function Block({ block }: { block: LessonBlock }) {
  switch (block.type) {
    case 'paragraph':
      return <KruRichText text={block.text} />;
    case 'example':
      return (
        <View className="gap-1 border-l-[3px] border-cocoa-900 py-1 pl-4">
          {block.label ? (
            <View className="self-start rounded-[6px] border-[1.5px] border-cocoa-900 bg-white px-1.5">
              <Text variant="caption" weight="medium">
                {block.label}
              </Text>
            </View>
          ) : null}
          <KruRichText text={block.text} variant="lead" />
          {block.gloss ? (
            <MathText variant="small" tone="muted" text={block.gloss} />
          ) : null}
        </View>
      );
    case 'formula':
      return (
        <View className="items-center rounded-[18px] border-[1.5px] border-cocoa-900 bg-white px-5 py-5">
          <KruRichText text={block.text} variant="h4" className="text-center" />
        </View>
      );
    case 'tip':
      return <TrickBlock text={block.text} />;
    case 'trap':
      return (
        <View testID="lesson-trap-block">
          <TrickBlock text={block.text} warn />
        </View>
      );
    case 'diagram':
      return (
        <View className="rounded-[18px] border border-cocoa-200 bg-white px-3 py-4 md:px-5" testID="lesson-diagram">
          <Diagram svg={block.svg} alt={block.alt} />
          {block.alt.startsWith('ศัพท์ที่ออกบ่อย') ? (
            <View className="mt-4 border-t border-dashed border-cocoa-200 pt-4">
              <Button href="/kru/vocab" variant="outline" label={`ดูคำศัพท์ทั้งหมด ${VOCAB_TOTAL.toLocaleString('en-US')} คำ`} icon={<ArrowRight size={16} color="#3B2416" />} testID="vocab-hub-link" />
            </View>
          ) : null}
          {block.calc?.length ? (
            <View className="mt-3 gap-1 border-t border-dashed border-cocoa-200 pt-3 md:flex-row md:gap-4" testID="lesson-diagram-calc">
              <Text variant="body" weight="bold" className="md:w-24">
                คำนวณ
              </Text>
              <View className="flex-1 gap-1">
                {block.calc.map((l, i) => (
                  <MathText key={i} text={keepEquations(l)} />
                ))}
              </View>
            </View>
          ) : null}
        </View>
      );
    case 'list': {
      const folds = block.items.map(longItem);
      if (folds.every(Boolean) && block.items.length > 1 && folds.some((f) => f!.body.length > 90))
        return (
          <View className="border-t border-cocoa-900">
            {folds.map((f, i) => (
              <Fold key={i} head={f!.head} open={i === 0}>
                <KruRichText text={f!.body} />
              </Fold>
            ))}
          </View>
        );
      return (
        <View className="gap-2">
          {block.items.map((item, i) => (
            <View key={i} className="flex-row gap-3">
              {/^\s*(\*\*)?\s*\d{1,2}[.)]/.test(item) ? null : <Text weight="bold">{block.items.length > 1 ? `${i + 1}.` : '•'}</Text>}
              <KruRichText text={item} className="flex-1" />
            </View>
          ))}
        </View>
      );
    }
    case 'table':
      return <LessonTable header={block.header} rows={block.rows} />;
  }
}

/**
 * The lesson (knowledge) page: outline, sections, the 5-question ลองทำ quiz with เฉลย, then the
 * practice set and the next lesson. The sections read are saved as they scroll into view. On iPad
 * the whole page is paper (LessonInk).
 */
export default function LessonPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const me = useKruMe();
  useEffect(() => funnel('lesson_start', { once: true }), []);
  // A new lesson (บทถัดไป reuses this route) or another learner starts afresh: its own quiz and
  // reading. The old one sends its queued reading as it goes (LessonView's cleanup).
  return <LessonView key={`${id ?? ''}|${me?.user.id ?? ''}`} id={id ?? ''} />;
}

function LessonView({ id }: { id: string }) {
  useCaptureGuard();
  const narrow = useWindowDimensions().width < 768;
  const marks = useReadMode();
  // The lesson-done card: the bee bounces and sparkles once the card comes into view.
  const [cheer, setCheer] = useState(false);
  const lesson = useKruOwnedData((o) => kruApi.lesson(id, o), [id], { toast: false });
  const { catalog } = useKruCatalog();
  const me = useKruMe();
  const meFailed = useKruMeFailed();
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const submission = useRef<{ key: string; id: string } | null>(null);
  const [result, setResult] = useState<KruQuizResponse | null>(null);
  const [showAll, setShowAll] = useState(false);
  // iPad writing mode (LessonInk): the plain lesson, centred with blank margins to write in.
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState<string[]>([]);
  // The topic on screen now (its place in the outline), for the phone's top line.
  const [here, setHere] = useState(0);
  // The trial ended while the lesson was open: no more reading saves or checks from this page.
  const [trialOver, setTrialOver] = useState(false);
  const trialDone = useRef(false);
  // The section views (DOM nodes on web): observed with IntersectionObserver so a section counts
  // as read only once it enters view, without forced getBoundingClientRect() scroll reads. On native,
  // track layout y/height.
  const offsets = useRef<Record<string, unknown>>({});
  const layouts = useRef<Record<string, { y: number; height: number }>>({});
  const rowY = useRef(0);
  const colY = useRef(0);
  const pending = useRef<Set<string>>(new Set());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingReader = useRef<string | null>(null);
  const seenSetRef = useRef<Set<string>>(new Set());
  const markSeenRef = useRef<(ids: string[]) => void>(() => undefined);

  useEffect(() => {
    if (lesson.data) {
      seenSetRef.current = new Set(lesson.data.seen);
      setSeen(lesson.data.seen);
    }
  }, [lesson.data]);
  // The quiz was updated while the lesson was open (409 quiz_changed): the learner reloads it, and
  // the new questions start with no choices (none of the old answers or check id carry over).
  const [outdated, setOutdated] = useState(false);
  const quizRevNow = lesson.data?.quizRev;
  useEffect(() => {
    setOutdated(false);
    setAnswers({});
    setResult(null);
    setShowAll(false);
    submission.current = null;
  }, [quizRevNow]);
  // Leaving the lesson sends what is still queued, once (no retry after that).
  const sendRef = useRef<(() => void) | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (pending.current.size) sendRef.current?.();
    },
    [],
  );

  const loadedLessonId = lesson.data?.info.id ?? null;
  const loadedOutline = useMemo(() => (lesson.data ? lessonOutline(lesson.data.doc) : []), [lesson.data]);

  // Web reading progress: IntersectionObserver replaces the per-scroll getBoundingClientRect() loop.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof IntersectionObserver === 'undefined' || !loadedLessonId) return;
    const nodeToId = new Map<Element, string>();
    const io = new IntersectionObserver(
      (entries) => {
        const fresh: string[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const sid = nodeToId.get(entry.target);
          if (sid && !seenSetRef.current.has(sid)) fresh.push(sid);
        }
        if (fresh.length) markSeenRef.current(fresh);
      },
      { rootMargin: '0px 0px -20% 0px', threshold: 0 },
    );
    for (const [sid, node] of Object.entries(offsets.current)) {
      if (node instanceof Element) {
        nodeToId.set(node, sid);
        io.observe(node);
      }
    }
    return () => io.disconnect();
  }, [loadedLessonId, loadedOutline]);

  // Web mobile sticky TOC indicator: disabled on desktop (where the mobile TOC isn't shown).
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof IntersectionObserver === 'undefined' || !loadedLessonId || !narrow || writing) return;
    const nodeToIdx = new Map<Element, number>();
    const activeAbove = new Set<number>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const idx = nodeToIdx.get(entry.target);
          if (idx === undefined) continue;
          const limit = entry.rootBounds ? entry.rootBounds.bottom : 0;
          if (entry.isIntersecting || entry.boundingClientRect.top < limit) activeAbove.add(idx);
          else activeAbove.delete(idx);
        }
        setHere(activeAbove.size ? Math.max(...activeAbove) : 0);
      },
      { rootMargin: '0px 0px -60% 0px', threshold: 0 },
    );
    loadedOutline.forEach((o, idx) => {
      const node = offsets.current[o.id];
      if (node instanceof Element) {
        nodeToIdx.set(node, idx);
        io.observe(node);
      }
    });
    return () => io.disconnect();
  }, [loadedLessonId, loadedOutline, narrow, writing]);

  if (!me && meFailed) {
    const retry = () => {
      refreshKruMe().catch(() => undefined);
      lesson.reload();
    };
    return <KruPage><ErrorState message="โหลดข้อมูลไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง" onRetry={retry} /></KruPage>;
  }
  if (lesson.loading || !me) return <KruPage><Loading /></KruPage>;
  if (trialEnded(lesson.error) || trialOver) return <KruPage><TrialGate /></KruPage>;
  if (paidOnly(lesson.error)) return <KruPage><TrialGate paidPart /></KruPage>;
  if (!lesson.data) return <KruPage><ErrorState message={loadErrorMessage(lesson.error, 'ไม่พบบทเรียนนี้ หรือยังเขียนไม่เสร็จ')} onRetry={lesson.reload} /></KruPage>;

  const { info, doc, quiz, quizRev } = lesson.data;
  const flashcardCount = (lesson.data as { flashcardCount?: number }).flashcardCount;
  const part = catalog.parts.find((p) => p.id === info.partId)!;
  const outline = loadedOutline;
  const drills = lessonSetsOf(catalog, info.id);
  const practice = (doc.practiceSetId ? kruSet(catalog, doc.practiceSetId) : undefined) ?? drills[0];
  const next = doc.nextLessonId ? kruLesson(catalog, doc.nextLessonId) : undefined;

  const sendReading = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const reader = pendingReader.current;
    const batch = [...pending.current];
    pending.current.clear();
    pendingReader.current = null;
    if (!reader || !batch.length || trialDone.current) return;
    kruApi.reading(info.id, batch, reader).catch((e) => {
      // The trial is over: refused for good, so no retry; the page shows the plan gate.
      if (trialEnded(e)) {
        endTrial();
        return;
      }
      // Signed out (the session expired): no timed retry, which would fail the same way; the
      // learner signs in again (the page header and the next request lead there).
      if (needsSignIn(e)) {
        if (!alive.current) return;
        // Not saved: those sections don't count as read here either, so reading them again after
        // signing in queues them again (for whoever is signed in then, never for this batch's reader).
        for (const b of batch) seenSetRef.current.delete(b);
        setSeen((s) => s.filter((x) => !batch.includes(x)));
        toastError(e, 'บันทึกความคืบหน้าการอ่านไม่สำเร็จ');
        // Learn that the session is gone: the page then leads to signing in.
        refreshKruMe().catch(() => undefined);
        return;
      }
      // Put the sections back (for the same learner) so the next scroll sends them again; not
      // when that learner is no longer the one signed in.
      const gone = e instanceof ApiError && e.code === 'account_changed';
      if (!gone && (!pendingReader.current || pendingReader.current === reader)) {
        pendingReader.current = reader;
        batch.forEach((b) => pending.current.add(b));
        // Try again later on its own too (the learner may not scroll to anything new).
        if (!timer.current && alive.current) timer.current = setTimeout(sendReading, 15000);
      }
      // Only while this lesson is open: a failure after leaving must not show on the next page.
      if (alive.current) toastError(e, 'บันทึกความคืบหน้าการอ่านไม่สำเร็จ จะลองใหม่เมื่ออ่านต่อ');
    });
  };

  sendRef.current = sendReading;

  function endTrial() {
    trialDone.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    pending.current.clear();
    if (alive.current) setTrialOver(true);
  }

  const markSeen = (fresh: string[]) => {
    const added = fresh.filter((sid) => !seenSetRef.current.has(sid));
    if (!added.length) return;
    for (const sid of added) seenSetRef.current.add(sid);
    setSeen((s) => [...new Set([...s, ...added])]);
    // The queue belongs to the learner who read it: if the account changed, send the old queue
    // under its own learner first (the server refuses it if that learner is gone), then start anew.
    const reader = me.user.id;
    if (pendingReader.current && pendingReader.current !== reader) sendReading();
    pendingReader.current = reader;
    added.forEach((f) => pending.current.add(f));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(sendReading, 1500);
  };
  markSeenRef.current = markSeen;

  const onScrollNative = (scrollY: number, height: number) => {
    const view = height;
    setHere(
      Math.max(
        0,
        outline.findLastIndex((o) => {
          const rect = layouts.current[o.id];
          return rect ? rowY.current + colY.current + rect.y - scrollY < view * 0.4 : false;
        }),
      ),
    );
    const fresh = Object.entries(layouts.current)
      .filter(([sid, rect]) => {
        const top = rowY.current + colY.current + rect.y - scrollY;
        const bottom = top + rect.height;
        return top < view * 0.8 && bottom > 0 && !seenSetRef.current.has(sid);
      })
      .map(([sid]) => sid);
    if (fresh.length) markSeen(fresh);
  };

  const check = async () => {
    setBusy(true);
    // One id per check: a retry of the same answers after a lost reply sends the same id, so the
    // server records the check once; new answers (or ทำอีกครั้ง) get a new one.
    const key = JSON.stringify(answers);
    if (submission.current?.key !== key) submission.current = { key, id: newClientId() };
    try {
      setResult(await kruApi.quiz(info.id, quiz.map((q) => ({ questionId: q.id, choice: answers[q.id] ?? null })), submission.current.id, quizRev));
      funnel('quiz_done');
      submission.current = null;
    } catch (e) {
      if (trialEnded(e)) {
        endTrial();
        return;
      }
      if (!alive.current) return;
      if (e instanceof ApiError && e.code === 'quiz_changed') setOutdated(true);
      // An expired or changed session: learn who is signed in now (the retry id stays for the same answers).
      if (needsSignIn(e) || (e instanceof ApiError && e.code === 'account_changed')) refreshKruMe().catch(() => undefined);
      toastError(e, 'ตรวจคำตอบไม่สำเร็จ ลองอีกครั้ง');
    } finally {
      setBusy(false);
    }
  };

  const lessonBody = (
    <>
      {writing ? (
        <WritingHeader tags={[part.title, doc.kicker ?? info.title]} title={doc.title} subtitle={doc.subtitle} />
      ) : (
        <>
          <BackLink href={`/kru/part?id=${info.partId}`} label={`กลับ ${part.title}`} />
          <LessonBanner kicker={`${part.title} · ${doc.kicker ?? info.title}`} title={doc.title} subtitle={doc.subtitle} action={<SaveButton kind="lesson" id={info.id} onDark />} />
          <View className="mt-3">
            <LessonSettings label="พิมพ์บทนี้ (A4)" target={{ lessonId: info.id }} owner={me.user.id} paid={me.trial.state === 'paid'} testID="print" />
          </View>
        </>
      )}
      <View
        className={writing ? 'flex-row justify-center' : 'flex-row flex-wrap gap-10 md:mt-6'}
        onLayout={(e) => {
          rowY.current = e.nativeEvent.layout.y;
        }}
      >
        {/* Phones (L pick 6A): no "ในบทนี้" box; a slim bar sticks to the top instead. */}
        {narrow ? null : (
        <View className="w-full gap-1 md:w-60" style={writing ? { display: 'none' } : undefined} testID="lesson-outline">
          <Text variant="h4" className="mb-2">
            ในบทนี้
          </Text>
          {outline.map((s) => (
            <Text key={s.id} variant="small" weight={seen.includes(s.id) ? 'medium' : 'regular'} tone={seen.includes(s.id) ? 'ink' : 'muted'} className="border-b border-cocoa-200 py-2">
              {noNumber(s.title)}
            </Text>
          ))}
        </View>
        )}
        <View
          className={writing ? 'w-full max-w-[760px] gap-12' : 'min-w-full sm:min-w-[300px] max-w-[760px] flex-1 gap-12'}
          onLayout={(e) => {
            colY.current = e.nativeEvent.layout.y;
          }}
        >
          {narrow && !writing ? (
            <View style={STICKY} className="-mx-4 -mb-6 border-b border-cocoa-200 bg-white px-4 py-2.5" testID="lesson-outline">
              <Text variant="caption" weight="bold" numberOfLines={1}>
                หัวข้อ {here + 1}/{outline.length} · {noNumber(outline[here]?.title ?? '')}
              </Text>
            </View>
          ) : null}
          {doc.sections.map((s, i) => (
            <View
              key={s.id}
              className="gap-4"
              ref={(n) => void (offsets.current[s.id] = n)}
              onLayout={(e) => {
                const { y, height } = e.nativeEvent.layout;
                layouts.current[s.id] = { y, height };
              }}
            >
              <View className="flex-row items-center gap-3">
                <NumberDot n={i + 1} size={30} />
                <Text variant="h3" className="flex-1">
                  {noNumber(s.title)}
                </Text>
              </View>
              {joinLists(s.blocks).map((b, j) => (
                <Block key={j} block={b} />
              ))}
            </View>
          ))}
          <View
            className="gap-5"
            ref={(n) => void (offsets.current.quiz = n)}
            onLayout={(e) => {
              const { y, height } = e.nativeEvent.layout;
              layouts.current.quiz = { y, height };
            }}
            testID="lesson-quiz"
          >
            <View className="flex-row items-center gap-3">
              <NumberDot n={doc.sections.length + 1} size={30} />
              <Text variant="h3">ลองทำ {LESSON_QUIZ_SIZE} ข้อ</Text>
            </View>
            <Card tone="white" size="card" shadow={false} testID="lesson-quiz-card">
              {quiz.map((q, i) => {
                const review = result?.review.find((r) => r.questionId === q.id);
                return (
                  <QuizRow
                    key={q.id}
                    n={i + 1}
                    last={i === quiz.length - 1}
                    question={q}
                    choice={answers[q.id]}
                    // Fixed while the check is on its way, so the เฉลย shown matches the answer sent.
                    onChoose={result || busy ? undefined : (c) => setAnswers((a) => ({ ...a, [q.id]: c }))}
                    review={review}
                    showExplanation={!!review && (showAll || !review.correct)}
                  />
                );
              })}
            </Card>
            {result ? (
              <View className="flex-row flex-wrap items-center gap-3">
                <Text variant="h4" testID="quiz-score">
                  ถูก {result.correct} จาก {result.total} ข้อ · ความเข้าใจ {result.pct}%
                </Text>
                <Button variant="outline" size="sm" label={showAll ? 'ซ่อนเฉลยข้อที่ถูก' : `ดูเฉลยทั้ง ${LESSON_QUIZ_SIZE} ข้อ`} onPress={() => setShowAll((s) => !s)} />
                <Button variant="outline" size="sm" label="ทำอีกครั้ง" onPress={() => (setResult(null), setAnswers({}), setShowAll(false))} />
              </View>
            ) : outdated ? (
              <View className="flex-row flex-wrap items-center gap-3" testID="quiz-outdated">
                <Text tone="danger">คำถามชุดนี้มีการปรับปรุง โหลดคำถามใหม่แล้วทำอีกครั้ง</Text>
                <Button label="โหลดคำถามใหม่" onPress={lesson.reload} testID="quiz-reload" />
              </View>
            ) : (
              <Button label="ตรวจคำตอบ" onPress={check} busy={busy} disabled={Object.keys(answers).length < quiz.length} testID="quiz-check" />
            )}
          </View>
          {/* Lesson done (L pick 7C): the bee cheers in a speech bubble, then practise this lesson or go on. */}
          <InView kind="pop" onShow={() => setCheer(true)}>
          <FxStyle />
          <Card tone="white" size="card" testID="lesson-done">
            <View className="flex-row items-end gap-2.5">
              <View className="relative">
                {cheer ? (
                  <Fx kind="boom" key="cheer">
                    <Sticker name="bee-thumbs-up" size={narrow ? 92 : 120} />
                    <Sparks count={10} spread={56} />
                  </Fx>
                ) : (
                  <Sticker name="bee-thumbs-up" size={narrow ? 92 : 120} />
                )}
              </View>
              <View className="flex-1 rounded-[18px] rounded-bl-[4px] border-[1.5px] border-cocoa-900 bg-hive-200 px-4 py-2.5">
                <Text variant="h4">จบบทแล้ว เยี่ยมมาก!</Text>
                <Text variant="small">ลองทำข้อสอบเพิ่ม จะได้รู้ว่าจำได้แน่น</Text>
              </View>
            </View>
            <View className="mt-4 flex-row gap-2">
              {practice ? <Button href={`/kru/set?id=${practice.id}`} variant="dark" label="ฝึกทำข้อสอบบทนี้เพิ่ม" className="flex-[1.3] !px-3" /> : null}
              {next ? <Button href={next.ready ? `/kru/lesson?id=${next.id}` : `/kru/lessons?part=${next.partId}`} variant="outline" label="เรียนบทถัดไป" className="flex-1 !px-3" /> : null}
            </View>
            <LessonCards lessonId={info.id} partId={info.partId} count={flashcardCount} />
            {drills.length > 1 ? (
              <View className="mt-4 gap-2" testID="lesson-sets">
                <Text variant="small" weight="bold">{`ชุดฝึกบทนี้ (${drills.length} ชุด ชุดละ ${drills[0].questionCount} ข้อ)`}</Text>
                <View className="flex-row flex-wrap gap-2">
                  {drills.map((x) => (
                    <Button key={x.id} href={`/kru/set?id=${x.id}`} variant="outline" size="sm" label={`ชุดที่ ${x.number}`} testID={`lesson-set-${x.id}`} />
                  ))}
                </View>
              </View>
            ) : null}
          </Card>
          </InView>
          {writing ? null : <LessonEnd sources={doc.sources ?? []} />}
        </View>
      </View>
    </>
  );

  return (
    <LessonMarks.Provider value={marks}>
    <KruPage testID="kru-lesson" onScroll={Platform.OS === 'web' ? undefined : onScrollNative} noByline={!writing}>
      <Suspense fallback={<View className="gap-6">{lessonBody}</View>}>
        <LessonInk key={me.user.id} userId={me.user.id} lessonId={info.id} title={doc.title} writing={writing} onWritingChange={setWriting} exportLocked={me.trial.state !== 'paid'}>
          {lessonBody}
        </LessonInk>
      </Suspense>
    </KruPage>
    </LessonMarks.Provider>
  );
}

/** The way from a lesson to its own flashcards; uses lesson.flashcardCount when supplied, falling back to an API fetch only when undefined. */
function LessonCards({ lessonId, partId, count }: { lessonId: string; partId: string; count?: number }) {
  if (typeof count === 'number') {
    if (!count) return null;
    return <Button href={`/kru/flashcards?part=${partId}&lesson=${lessonId}&from=lesson`} variant="outline" block label={`อ่านสรุปบทนี้ แล้วฝึกด้วยการ์ด ${count} ใบ`} className="mt-2" testID="lesson-flashcards" />;
  }
  return <LessonCardsFallback lessonId={lessonId} partId={partId} />;
}

function LessonCardsFallback({ lessonId, partId }: { lessonId: string; partId: string }) {
  const feed = useKruData(() => kruApi.flashcards({ lessonId }), [lessonId], { toast: false });
  const n = feed.data?.cards.length ?? 0;
  if (!n) return null;
  return <Button href={`/kru/flashcards?part=${partId}&lesson=${lessonId}&from=lesson`} variant="outline" block label={`อ่านสรุปบทนี้ แล้วฝึกด้วยการ์ด ${n} ใบ`} className="mt-2" testID="lesson-flashcards" />;
}

/**
 * The lesson's heading in writing mode (L's pick 3): light, so the page stays paper. Sky tags, the
 * title over a honey highlighter stroke, the subtitle, the bee holding a pencil, a dashed line.
 */
function WritingHeader({ tags, title, subtitle }: { tags: string[]; title: string; subtitle?: string }) {
  return (
    <View className="w-full max-w-[760px] flex-row flex-wrap items-end gap-4 self-center pb-6" style={{ borderBottomWidth: 2, borderStyle: 'dashed', borderColor: '#4A2C1C' }} testID="writing-header">
      <View className="min-w-[200px] flex-1 gap-3">
        <View className="flex-row flex-wrap gap-2">
          {tags.filter(Boolean).map((t) => (
            <Text key={t} variant="small" weight="bold" className="rounded-full bg-sky-100 px-3 py-1">
              {t}
            </Text>
          ))}
        </View>
        <View className="flex-row">
          <Text variant="h2" style={{ backgroundImage: 'linear-gradient(transparent 58%, #FFC93C 58%, #FFC93C 92%, transparent 92%)', paddingHorizontal: 4 } as object}>
            {title}
          </Text>
        </View>
        {subtitle ? (
          <Text tone="muted">{subtitle}</Text>
        ) : null}
      </View>
      <Image source={STICKERS['bee-hold-pencil'].src} style={{ width: 120, height: 120 }} resizeMode="contain" accessibilityIgnoresInvertColors />
    </View>
  );
}

/**
 * The lesson's last line (L, 2026-12-22): the credit to its references on the left, closed until tapped,
 * and the maker on the right. The list drops under both at full width, so neither moves. On the
 * website the footer already has the maker's line, so only the credit shows here.
 */
function LessonEnd({ sources }: { sources: readonly LessonSource[] }) {
  const [open, setOpen] = useState(false);
  const maker = showTabBar();
  if (!sources.length && !maker) return null;
  return (
    <View testID="lesson-sources" className="-mt-4">
      <View className="min-h-[44px] flex-row flex-wrap items-center gap-x-3">
        {sources.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={() => setOpen((o) => !o)}
            testID="lesson-sources-toggle"
            className="min-h-[44px] flex-row items-center gap-1"
          >
            <Text variant="caption" tone="muted">
              {`ที่มาของเนื้อหา (${sources.length})`}
            </Text>
            <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
              <Icon name="chevron-down" size={14} color={color.muted} />
            </View>
          </Pressable>
        ) : null}
        {maker ? <Byline className="ml-auto" /> : null}
      </View>
      {open ? (
        <View className="gap-1.5 pb-2" testID="lesson-sources-list">
          {sources.map((s, i) => {
            const safeUrl = s.url && isSafeExternalHttpUrl(s.url) ? s.url : null;
            return (
              <Text
                key={`${i}-${s.title}`}
                variant="caption"
                tone="muted"
                className={safeUrl ? 'underline' : ''}
                accessibilityRole={safeUrl ? 'link' : undefined}
                onPress={safeUrl ? () => void Linking.openURL(safeUrl).catch(() => undefined) : undefined}
              >
                {s.note ? `${s.title} · ${s.note}` : s.title}
              </Text>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

