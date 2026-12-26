import { type KruPartId, attemptPct, gapText, kruMajor, kruPart, lessonsOf } from '@beeready/shared';
import { type Href, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Button, Card, EdgeRow, FilterBar, Highlight, Loading, NumberedRow, Pill, QuoteSlider, ErrorState, Sticker, Text, TextLink } from '@/components/bee';
import { AnalysisBlock, FocusChips } from '@/components/kru/analysis';
import { LessonCard } from '@/components/kru/lesson-card';
import { StudyDoors } from '@/components/kru/study-doors';
import { VOCAB_TOTAL } from '@/lib/vocab-count';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { PartBanner } from '@/components/kru/part-banner';
import { kruApi, loadErrorMessage } from '@/lib/kru-api';
import { useKruCatalog, useKruMe, useKruOwnedData } from '@/lib/kru-hooks';
import { nextLesson, splitLessons } from '@/lib/lesson-groups';

/** Cheer-up quotes for the dark slider at the bottom of a ภาค page. */
const CHEERS = [
  ['วันนี้ทำได้แค่ชุดเดียวก็ไม่เป็นไร ทุกข้อที่ฝึกคือคะแนนที่เก็บไว้ในวันสอบ', 'สู้ต่ออีกนิด'],
  ['ยังไม่เก่งวันนี้ ไม่ได้แปลว่าจะไม่ผ่าน ทุกคนที่สอบติดก็เคยตอบผิดมาก่อน', 'ผิดเพื่อจำ'],
  ['ไม่ต้องรีบเท่าใคร ขอแค่ไม่หยุด ทำวันละนิดจนถึงวันสอบ', 'ค่อยเป็นค่อยไป'],
  ['ข้อที่ผิดวันนี้ คือข้อที่จะไม่ผิดในห้องสอบ อ่านเฉลยแล้วไปต่อ', 'เรียนจากเฉลย'],
  ['อีกไม่นานจะได้เป็นครูแล้ว เด็ก ๆ กำลังรอครูอยู่', 'เป้าหมายของเรา'],
] as const;

/** Dynamic cheering copy for the bee block based on the live streak (#46). */
function streakCheer(streak: number): { title: string; line: string; sticker: 'bee-try-again' | 'bee-ready' | 'bee-hold-pencil' | 'bee-thumbs-up' } {
  if (streak >= 7) {
    return { title: `ต่อเนื่อง ${streak} วันแล้ว!`, line: 'วินัยสุดยอดเลย ทำต่อไปแบบนี้ทุกวัน สนามสอบจริงไม่น่ากลัวแล้ว', sticker: 'bee-thumbs-up' };
  }
  if (streak >= 3) {
    return { title: `มาได้ ${streak} วันติดแล้ว!`, line: 'กำลังเข้าจังหวะเลย รักษาสถิตินี้ไว้ อีกนิดจะครบสัปดาห์แล้ว', sticker: 'bee-hold-pencil' };
  }
  if (streak >= 1) {
    return { title: `เริ่มต้นดีมาก (${streak} วัน)`, line: 'ทำต่อเนื่องทุกวันจะจำแม่นขึ้นกว่าเดิมหลายเท่า พรุ่งนี้แวะมาฝึกอีกนะ', sticker: 'bee-ready' };
  }
  return { title: 'เริ่มนับวันแรกกันเลย', line: 'แค่วันละชุดเล็ก ๆ ก็เริ่มสร้างนิสัยการอ่านได้แล้ว ผึ้งน้อยเป็นกำลังใจให้', sticker: 'bee-try-again' };
}

export default function PartPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { catalog } = useKruCatalog();
  const part = kruPart(catalog, id ?? '');
  if (!part) return <KruPage><ErrorState message="ไม่พบภาคนี้" backTo="/kru" /></KruPage>;
  if (part.format === 'portfolio') return <PartCPortfolio part={part} catalog={catalog} />;
  return <PartPractice part={part} catalog={catalog} />;
}

/** ภาค ค: portfolio guide, Part C lessons, and SJT practice sets — avoids fetching unused practice/history/daily/flash/mistakes hooks. */
function PartCPortfolio({ part, catalog }: { part: NonNullable<ReturnType<typeof kruPart>>; catalog: ReturnType<typeof useKruCatalog>['catalog'] }) {
  const analysis = useKruOwnedData((o) => kruApi.analysis(o));
  const lessons = useKruOwnedData((o) => kruApi.lessons(o));
  const partSets = catalog.sets.filter((x) => x.partId === part.id);
  const latest = analysis.data?.latestFull[part.id] ?? null;
  const partCLessons = lessonsOf(catalog, 'c');
  const sjtSets = partSets.filter(
    (x) => x.subjectId === 'c-sjt' || x.topicIds.some((t) => t.startsWith('c-sjt')),
  );
  return (
    <KruPage testID="kru-part">
      <BackLink href="/kru" label="กลับ" />
      <PartBanner partId={part.id} latestPct={latest ? attemptPct(latest) : null} />
      <Card tone="cream" size="card" className="gap-4" testID="part-c-portfolio-card">
        <Highlight size="small">แฟ้มสะสมงานและสัมภาษณ์</Highlight>
        <Text variant="h2">คู่มือจัดทำแฟ้มสะสมงาน (Portfolio Guide)</Text>
        <Text variant="small" tone="muted">
          ดูโครงสร้างแฟ้มทีละหมวด พร้อมตัวอย่างรายการเช็กและโน้ตส่วนตัวที่เก็บไว้ในเครื่องของคุณ
        </Text>
        <Button href="/kru/portfolio" variant="honey" label="เปิดคู่มือแฟ้มสะสมงาน" testID="part-c-portfolio-link" />
      </Card>

      {partCLessons.length > 0 ? (
        <>
          <SectionTitle
            title="Lessons"
            sub="บทเรียนเตรียมสัมภาษณ์ แฟ้มสะสมงาน และการสาธิตการสอน"
            right={<TextLink href="/kru/lessons?part=c" label="ดูบทเรียนทั้งหมด" size="body" />}
          />
          <EdgeRow testID="part-c-lessons">
            {partCLessons.slice(0, 8).map((l) => (
              <LessonCard key={l.id} lesson={l} understanding={lessons.data?.understanding[l.id] ?? null} />
            ))}
          </EdgeRow>
        </>
      ) : null}

      <SectionTitle
        title="ฝึกสถานการณ์จำลอง (SJT)"
        sub="ชุดฝึกสมรรถนะวิชาชีพ คุณธรรม จริยธรรม และแนวสัมภาษณ์"
        right={sjtSets.length > 0 ? <Pill tone="cream">{`${sjtSets.length} ชุด`}</Pill> : undefined}
      />
      {sjtSets.length > 0 ? (
        <View className="flex-row flex-wrap gap-3" testID="part-c-sjt-sets">
          {sjtSets.map((x) => (
            <Card key={x.id} tone="white" size="box" className="min-w-full flex-1 gap-3 sm:min-w-[260px]">
              <View className="flex-row flex-wrap items-center justify-between gap-2">
                <Pill tone="cream">{`${x.questionCount} ข้อ`}</Pill>
              </View>
              <Text variant="h4">{x.title}</Text>
              <Button href={`/kru/set?id=${x.id}`} variant="dark" size="sm" label="เริ่มฝึกชุดนี้" testID={`sjt-set-${x.id}`} />
            </Card>
          ))}
        </View>
      ) : (
        <Card tone="white" size="box" testID="part-c-sjt-empty">
          <Text variant="small" tone="muted">
            ชุดฝึกสถานการณ์จำลอง (SJT) กำลังเตรียมเนื้อหา เร็ว ๆ นี้
          </Text>
        </Card>
      )}

      <NumberedRow n="01" title="แฟลชการ์ดทบทวน" meta="หลักการและข้อควรจำภาค ค." href="/kru/flashcards?part=c" testID="part-flashcards-row" />
    </KruPage>
  );
}

function PartPractice({ part, catalog }: { part: NonNullable<ReturnType<typeof kruPart>>; catalog: ReturnType<typeof useKruCatalog>['catalog'] }) {
  const me = useKruMe();
  const { loaded: catalogLoaded } = useKruCatalog();
  const analysis = useKruOwnedData((o) => kruApi.analysis(o));
  const history = useKruOwnedData((o) => kruApi.history(part.id as KruPartId, o), [part.id], { toast: false });
  const lessons = useKruOwnedData((o) => kruApi.lessons(o));
  const daily = useKruOwnedData((o) => kruApi.daily(o), [], { toast: false });
  const flash = useKruOwnedData(() => kruApi.flashcards({ partId: part.id as KruPartId }), [part.id], { toast: false });
  const mistakes = useKruOwnedData((o) => kruApi.mistakes({ part: part.id as KruPartId }, o), [part.id], { toast: false });
  const [filter, setFilter] = useState<string>('overall');

  const learnerMajorId = me?.profile?.majorId ?? null;
  const learnerMajor = learnerMajorId ? kruMajor(learnerMajorId) : undefined;
  const partSets = catalog.sets.filter((x) => x.partId === part.id);
  const hasSets = partSets.length > 0;
  const partReady = part.contentReady || hasSets;
  const latest = analysis.data?.latestFull[part.id] ?? null;

  const pa = analysis.data?.analysis.parts.find((p) => p.partId === part.id);
  const isMyMajorLesson = (l: (typeof catalog.lessons)[number]) =>
    !!learnerMajorId && (l.majorId === learnerMajorId || l.topicIds.includes(`b-${learnerMajorId}`));
  const list = lessonsOf(catalog, part.id, filter === 'overall' ? undefined : filter).sort((a, b) => {
    if (part.id === 'b' && learnerMajorId) {
      const am = isMyMajorLesson(a) ? 0 : 1;
      const bm = isMyMajorLesson(b) ? 0 : 1;
      if (am !== bm) return am - bm;
    }
    return a.order - b.order;
  });
  const h = history.data;
  // The next new set of what the filter shows: the whole part, or the picked subject.
  const nextSet = h ? (filter === 'overall' ? h.nextSet : (h.nextBySubject[filter] ?? null)) : null;
  // Filter sets for the active tab, prioritizing the learner's selected major on Part B.
  const visibleSets = partSets
    .filter((x) => filter === 'overall' || x.subjectId === filter)
    .sort((a, b) => {
      if (part.id === 'b' && learnerMajorId) {
        const am = a.majorId === learnerMajorId ? 0 : 1;
        const bm = b.majorId === learnerMajorId ? 0 : 1;
        if (am !== bm) return am - bm;
      }
      return 0;
    });
  // Every set of what the filter shows (from the catalog, so it needs no history).
  const allSets = (
    <View className="gap-3" testID="all-sets">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text variant="small" weight="bold">
          {`ชุดฝึกทั้งหมด (${visibleSets.length} ชุด)`}
        </Text>
      </View>
      <View className="flex-row flex-wrap gap-2">
        {visibleSets.map((x) => {
          const isMyMajor = !!learnerMajorId && x.majorId === learnerMajorId;
          const label = isMyMajor ? `★ ${x.title}` : x.title;
          return (
            <Button
              key={x.id}
              href={`/kru/set?id=${x.id}`}
              variant={isMyMajor ? 'honey' : 'outline'}
              size="sm"
              label={label}
              testID={`set-link-${x.id}`}
            />
          );
        })}
      </View>
    </View>
  );

  const partAll = lessonsOf(catalog, part.id as KruPartId);
  // The lessons only, as the landing page counts them (the reading aids are listed with them, not counted).
  const partLessons = splitLessons(partAll).main;
  // ภาค ก with nothing scored yet: one place to start instead of an empty analysis.
  const isNew = part.id === 'a' && pa?.pct === null;
  const openSet = h?.inProgress[0] ?? null;
  const startLesson = nextLesson(partAll, (id) => (lessons.data?.understanding[id] ?? null) !== null);
  const learnt = partLessons.filter((l) => (lessons.data?.understanding[l.id] ?? null) !== null).length;
  const partFlash = (flash.data?.cards ?? []).filter((c) => c.subjectId.startsWith(`${part.id}-`) && (!c.majorId || !learnerMajorId || c.majorId === learnerMajorId)).length;

  return (
    <KruPage testID="kru-part">
      <BackLink href="/kru" label="กลับ" />
      <PartBanner partId={part.id} latestPct={latest ? attemptPct(latest) : null} />
      {part.id === 'b' ? (
        learnerMajor ? (
          <Card tone="cream" size="box" className="flex-row flex-wrap items-center justify-between gap-3" testID="part-b-major-active">
            <View className="min-w-[200px] flex-1 gap-0.5">
              <Text variant="caption" tone="muted">
                วิชาเอกที่เลือกไว้
              </Text>
              <Text variant="body" weight="bold">
                {learnerMajor.title}
              </Text>
              {catalogLoaded && partSets.some((x) => !!x.majorId) && !partSets.some((x) => x.majorId === learnerMajorId) ? (
                <Text variant="small" tone="muted" testID="part-b-major-soon">
                  ชุดฝึกวิชาเอกนี้กำลังจัดทำ เร็ว ๆ นี้ ระหว่างนี้ฝึกการจัดการเรียนการสอนและกฎหมายได้เลย
                </Text>
              ) : null}
            </View>
            <Button href="/kru/profile" variant="outline" size="sm" label="เปลี่ยนวิชาเอก" testID="part-b-change-major-link" />
          </Card>
        ) : (
          <Card tone="honey" size="box" className="flex-row flex-wrap items-center justify-between gap-4" testID="part-b-major-callout">
            <View className="min-w-[200px] flex-1 gap-1">
              <Text variant="h4">เลือกวิชาเอกของคุณ</Text>
              <Text variant="small">
                ระบุวิชาเอกในหน้าโปรไฟล์ เพื่อให้ระบบจัดลำดับและเน้นชุดฝึกที่ตรงสายสอบให้ก่อน
              </Text>
            </View>
            <Button href="/kru/profile" variant="dark" size="sm" label="เลือกวิชาเอกที่โปรไฟล์" testID="part-b-pick-major-link" />
          </Card>
        )
      ) : null}
      {part.id === 'b' && me && me.trial.state !== 'paid' ? (
        <Card tone="honey" size="box" className="flex-row flex-wrap items-center justify-between gap-4" testID="part-b-paid-note">
          <View className="min-w-[200px] flex-1 gap-1">
            <Text variant="h4">ภาค ข. พร้อมให้ฝึกเมื่อเลือกแพ็กเกจ</Text>
            <Text variant="small">ดูรายการบทเรียนและชุดฝึกได้เลย เมื่อเลือกแพ็กเกจก็เริ่มฝึกได้ทุกชุด</Text>
          </View>
          <Button href="/kru/plans" variant="dark" size="sm" label="ดูแพ็กเกจ" testID="part-b-paid-plans" />
        </Card>
      ) : null}
      {!partReady ? (
        <Card tone="white" size="card">
          <Text variant="lead">เนื้อหาภาคนี้กำลังเตรียม เร็ว ๆ นี้</Text>
        </Card>
      ) : null}

      {isNew ? (
        // Waits for both, so the step shown is the right one from the start; a failed load still shows one.
        history.loading || lessons.loading ? (
          <Loading />
        ) : openSet ? (
          <StartCard title="ทำชุดที่ค้างไว้ต่อเลย" line={openSet.title} button="ทำต่อ" href={`/kru/attempt?id=${openSet.attemptId}`} />
        ) : startLesson ? (
          <StartCard
            title={partAll.some((l) => (lessons.data?.understanding[l.id] ?? null) !== null) ? 'บทต่อไปของคุณ' : 'เริ่มจากตรงนี้'}
            line={startLesson.title}
            button="เริ่มอ่าน"
            href={`/kru/lesson?id=${startLesson.id}`}
            other={h?.nextSet ? { label: 'หรือลองทำข้อสอบก่อน', href: `/kru/set?id=${h.nextSet.id}` } : undefined}
          />
        ) : h?.nextSet ? (
          <StartCard title="อ่านครบแล้ว ลองทำข้อสอบเลย" line={h.nextSet.title} button="เริ่มทำ" href={`/kru/set?id=${h.nextSet.id}`} />
        ) : null
      ) : pa && pa.subjects.length ? (
        <>
          <Text variant="h1" className="mt-6">
            {pa.pct === null ? `${part.title} ยังไม่มีผลวิเคราะห์` : (() => {
              const f = pa.subjects.find((x) => x.status === 'focus') ?? pa.subjects.find((x) => x.status === 'near');
              const notStarted = pa.subjects.find((x) => x.pct === null);
              return f ? `${part.title} ควรเน้น ${f.shortTitle}` : notStarted ? `${part.title} ลองเริ่ม ${notStarted.shortTitle}` : `${part.title} ผ่านเกณฑ์ทุกวิชา`;
            })()}
          </Text>
          <AnalysisBlock
            kicker={`${part.title} รวม`}
            total={pa}
            passPct={analysis.data!.analysis.passPct}
            note={pa.pct === null ? 'ยังไม่มีผล ทำชุดฝึกแล้วจะเห็นว่าควรเน้นวิชาไหน' : gapText(pa)}
            columns={pa.subjects.map((s) => ({ label: s.shortTitle, line: s }))}
            today={daily.data ? (daily.data.today?.[part.id] ?? { done: 0, right: 0 }) : null}
          />
          <FocusChips items={analysis.data!.partFocus[part.id]} />
        </>
      ) : analysis.loading ? (
        <Loading />
      ) : null}

      {part.subjects.length ? (
        <>
          <SectionTitle title="เรียนและทบทวน" sub="อ่านบทเรียนก่อน แล้วทวนด้วยการ์ดสั้น ๆ วันละรอบ" />
          <StudyDoors
            doors={[
              { id: 'lessons', art: 'prop-book-open', title: 'บทเรียน', line: 'ดูทุกบท กรองตามวิชา ประเภท หรือบทที่ยังไม่ได้เรียน', count: `${partLessons.length} บท${learnt ? ` · เรียนแล้ว ${learnt}` : ''}`, href: `/kru/lessons?part=${part.id}` },
              { id: 'flashcards', art: 'prop-sticky-note-yellow', title: 'แฟลชการ์ด', line: 'คละทุกบท หรือเลือกบทเอง รอบละ 10 ถึง 50 ใบ', count: flash.data ? `${partFlash.toLocaleString('en-US')} ใบ` : undefined, href: `/kru/flashcards?part=${part.id}` },
              ...(part.id === 'a' ? [{ id: 'vocab', art: 'bee-lightbulb' as const, title: 'คำศัพท์', line: 'ตารางคำและคำแปลแยกหมวด ฝึกต่อด้วยการ์ดได้', count: `${VOCAB_TOTAL.toLocaleString('en-US')} คำ`, href: '/kru/vocab' as const }] : []),
            ]}
          />
        </>
      ) : null}

      {partReady ? (
        <>
          <SectionTitle title={`ชุดฝึก${filter === 'overall' ? 'ภาพรวม' : part.subjects.find((s) => s.id === filter)?.shortTitle}`} sub="ทำให้ครบทั้งชุดก่อน แล้วค่อยดูเฉลย เฉลยของชุดที่ทำแล้วดูย้อนหลังได้เสมอ" />
      {part.subjects.length ? (
        <FilterBar
          testID="subject-filter"
          items={[{ id: 'overall', label: 'ภาพรวม' }, ...part.subjects.map((x) => ({ id: x.id, label: x.shortTitle }))]}
          value={filter}
          onChange={setFilter}
        />
      ) : null}

          {h ? (
            <View testID="practice-summary" className="gap-6 md:gap-[30px]">
              {nextSet ? (
                <NumberedRow art={<Sticker name="prop-exam-paper" size={72} />} title="ชุดใหม่" meta={`${nextSet.title} · ${nextSet.questionCount} ข้อ`} href={`/kru/set?id=${nextSet.id}`} testID="start-new-set" />
              ) : (
                <NumberedRow art={<Sticker name="prop-exam-paper" size={72} />} title="ชุดใหม่" meta="ทำครบทุกชุดแล้ว" />
              )}
              <NumberedRow
                art={<Sticker name="prop-checklist" size={72} />}
                title="ทำแล้ว"
                meta={`${h.passed.length + h.below.length} ชุด${h.inProgress.length ? ` · ค้างอยู่ ${h.inProgress.length} ชุด` : ''}`}
                href={`/kru/history?part=${part.id}&tab=${h.passed.length ? 'passed' : h.below.length ? 'below' : h.inProgress.length ? 'inProgress' : 'passed'}`}
                testID="part-done-row"
              />
              <NumberedRow art={<Sticker name="prop-notebook-ribbon" size={72} />} title="สมุดข้อผิด" meta={`${mistakes.data?.byPart?.[part.id as 'a'] ?? 0} ข้อ`} href={`/kru/mistakes?part=${part.id}`} testID="part-mistakes-row" />
            </View>
          ) : history.loading ? (
            <Loading />
          ) : history.error ? (
            // The sets come from the catalog: still offered while the history can't be loaded.
            <View className="gap-4">
              <ErrorState message={loadErrorMessage(history.error, 'โหลดประวัติชุดฝึกไม่สำเร็จ')} onRetry={history.reload} />
              {allSets}
            </View>
          ) : null}
        </>
      ) : null}

      <View className="mt-10 gap-6 md:mt-[70px]">
        {(() => {
          const streak = daily.data?.streak ?? 0;
          const cheer = streakCheer(streak);
          return (
            <Card testID="part-streak-bee" tone="honey" size="card" className="flex-row flex-wrap items-center gap-5">
              <Sticker name={cheer.sticker} size={88} />
              <View className="min-w-[200px] flex-1 gap-1">
                <View className="flex-row flex-wrap items-center gap-2">
                  <Highlight size="small" tone="white">กำลังใจวันนี้</Highlight>
                  <Pill testID="part-streak-pill">
                    <Text variant="caption" weight="bold">{`สตรีค ${streak} วัน`}</Text>
                  </Pill>
                </View>
                <Text variant="h4">{cheer.title}</Text>
                <Text variant="small">{cheer.line}</Text>
              </View>
            </Card>
          );
        })()}
        <QuoteSlider quotes={CHEERS.map(([q, w]) => [q, w] as const)} testID="cheer" />
      </View>
    </KruPage>
  );
}

/** One clear first step for someone with no results yet. */
function StartCard({ title, line, button, href, other }: { title: string; line: string; button: string; href: Href; other?: { label: string; href: Href } }) {
  return (
    <Card testID="part-start" tone="honey" size="card" className="flex-row flex-wrap items-center gap-5">
      <Sticker name="bee-ready" size={88} />
      <View className="min-w-[200px] flex-1 gap-1">
        <Text variant="h2">{title}</Text>
        <Text variant="body">{line}</Text>
      </View>
      <View className="min-w-full items-center gap-2 md:min-w-0">
        <Button block href={href} label={button} testID="part-start-go" />
        {other ? <TextLink href={other.href} label={other.label} testID="part-start-set" /> : null}
      </View>
    </Card>
  );
}
