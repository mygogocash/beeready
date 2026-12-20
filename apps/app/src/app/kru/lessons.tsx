import { type KruLessonInfo, type KruLessonTier, type KruPartId, attemptPct, kruPart, lessonsOf } from '@beeready/shared';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, useWindowDimensions, View, type ViewStyle } from 'react-native';

import { Button, ChoiceChips, EmptyState, ErrorState, Loading, Popup, Tabs, Text, TextField, TextLink, webTransition } from '@/components/bee';

import { LockSheet } from '@/components/kru/lock-sheet';
import { LessonCard } from '@/components/kru/lesson-card';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { PartBanner } from '@/components/kru/part-banner';
import { kruApi, loadErrorMessage } from '@/lib/kru-api';
import { useKruCatalog, useKruMe, useKruOwnedData, useKruSignedOut } from '@/lib/kru-hooks';
import { openPrint } from '@/lib/kru-print';
import { showToast } from '@/lib/kru-toast';

/**
 * All lessons of a part. Search and filters follow the picked "Airbnb" option: a search box, subject
 * chips with live counts that stay on screen while scrolling, and a filter popup whose button says how
 * many lessons it will show ("แสดง 4 บท") before it is applied.
 */
// Two states only, like the lesson cards: learnt (its ลองทำ was done) or not yet.
type Status = 'any' | 'unrated' | 'understood';
type TierFilter = 'all' | KruLessonTier;
const STATUSES: readonly Status[] = ['any', 'unrated', 'understood'];
const STATUS_TEXT: Record<Status, string> = {
  any: 'ทั้งหมด',
  unrated: 'ยังไม่ได้เรียน',
  understood: 'เรียนแล้ว',
};
const TIERS: readonly TierFilter[] = ['all', 'prestudy', 'textbook', 'atlas'];
const TIER_TEXT: Record<TierFilter, string> = {
  all: 'ทุกประเภท',
  prestudy: 'ปูพื้นฐาน',
  textbook: 'ตำราเต็ม',
  atlas: 'แผนภาพสรุป',
};

interface FilterState {
  subject: string;
  status: Status;
  tier: TierFilter;
  onlyMyMajor: boolean;
}

/** Sticks the chip bar to the top of the scrolling page (web); plain on native. */
const STICKY: ViewStyle = Platform.OS === 'web' ? ({ position: 'sticky', top: 0, zIndex: 5 } as unknown as ViewStyle) : {};

export default function AllLessons() {
  const narrow = useWindowDimensions().width < 768;
  const { part: partParam } = useLocalSearchParams<{ part?: string }>();
  const { catalog, failed: catalogFailed, reload: reloadCatalog } = useKruCatalog();
  const me = useKruMe({ redirect: false, requireProfile: false });
  // Guest mode (signed out): the list is open to look at; a lesson opens the sign-up sheet.
  const guest = useKruSignedOut() && !me;
  const [locked, setLocked] = useState<KruLessonInfo | null>(null);
  const part = kruPart(catalog, partParam ?? 'a') ?? kruPart(catalog, 'a')!;
  const learnerMajorId = me?.profile?.majorId ?? null;
  const [subject, setSubject] = useState('all');
  const [status, setStatus] = useState<Status>('any');
  const [tier, setTier] = useState<TierFilter>('all');
  const [onlyMyMajor, setOnlyMyMajor] = useState(false);
  const [query, setQuery] = useState('');
  const [popup, setPopup] = useState<FilterState | null>(null);
  const lessons = useKruOwnedData((o) => kruApi.lessons(o), [], { toast: false });
  const analysis = useKruOwnedData((o) => kruApi.analysis(o));

  const isMyMajor = (l: KruLessonInfo) =>
    !!learnerMajorId && (l.majorId === learnerMajorId || l.topicIds.includes(`b-${learnerMajorId}`));

  const all = lessonsOf(catalog, part.id as KruPartId).sort((a, b) => {
    if (part.id === 'b' && learnerMajorId) {
      const am = isMyMajor(a) ? 0 : 1;
      const bm = isMyMajor(b) ? 0 : 1;
      if (am !== bm) return am - bm;
    }
    return a.order - b.order;
  });

  const availableTiers = new Set(all.map((l) => l.tier).filter((t): t is KruLessonTier => !!t));
  const showTierBar = availableTiers.size > 1;
  const latest = analysis.data?.latestFull[part.id] ?? null;
  const understanding = (id: string) => lessons.data?.understanding[id] ?? null;

  const matches = (l: KruLessonInfo, f: FilterState) => {
    if (f.subject !== 'all' && l.subjectId !== f.subject) return false;
    if (f.tier !== 'all' && l.tier !== f.tier) return false;
    if (f.onlyMyMajor && learnerMajorId && !isMyMajor(l)) return false;
    const q = query.trim().toLowerCase();
    if (q && !`${l.title} ${l.description}`.toLowerCase().includes(q)) return false;
    const u = understanding(l.id);
    if (f.status === 'unrated') return u === null;
    if (f.status === 'understood') return u !== null;
    return true;
  };
  const currentFilter: FilterState = { subject, status, tier, onlyMyMajor };
  const shown = all.filter((l) => matches(l, currentFilter));
  // Chip counts follow the search and status, so a chip never promises lessons it won't show.
  // With a status filter the counts need the ratings: none shown until they load (an empty map
  // that loaded fine counts every lesson as unrated).
  const countable = (st: Status) => st === 'any' || !!lessons.data;
  const count = (s: string) =>
    countable(status) ? all.filter((l) => matches(l, { ...currentFilter, subject: s })).length : undefined;
  const extra = (status !== 'any' ? 1 : 0) + (tier !== 'all' ? 1 : 0) + (onlyMyMajor ? 1 : 0);
  const subjects = [{ id: 'all', label: 'ทั้งหมด' }, ...part.subjects.map((x) => ({ id: x.id, label: x.shortTitle }))];
  const clearAll = () => {
    setSubject('all');
    setStatus('any');
    setTier('all');
    setOnlyMyMajor(false);
    setQuery('');
  };

  return (
    <KruPage testID="kru-lessons" auth={guest ? 'public' : undefined} guestTabs={guest}>
      <BackLink href={guest ? '/kru' : `/kru/part?id=${part.id}`} label="กลับ" />
      <PartBanner partId={part.id} latestPct={latest ? attemptPct(latest) : null} />
      <SectionTitle title="บทเรียนทั้งหมด" sub={`บทเรียนทั้งหมดของ ${part.title}`} />
      <PrintAllRow partId={part.id} />
      {/* One block, so the sticky bar has the whole list to stick across. */}
      <View className="gap-5">
        <TextField value={query} onChange={setQuery} placeholder="ค้นหาชื่อบท หรือคำสำคัญ" accessibilityLabel="ค้นหาบทเรียน" testID="lesson-search" className="max-w-[520px]" />
        {showTierBar ? (
          <View testID="lesson-tier-bar">
            <ChoiceChips
              groupLabel="ประเภทบทเรียน"
              options={TIERS.filter((t) => t === 'all' || availableTiers.has(t))}
              value={tier}
              label={(t) => TIER_TEXT[t]}
              onChange={setTier}
              testIDPrefix="lesson-tier-chip"
            />
          </View>
        ) : null}
        {narrow ? (
          // Phones (L pick 3A without the filter button): one row of subject chips with counts, scrolls sideways.
          <View style={STICKY} className="-mx-4 bg-white py-2">
            <ScrollView horizontal showsHorizontalScrollIndicator={false} testID="lesson-tabs" accessibilityRole="tablist" contentContainerClassName="gap-2 px-4">
              {subjects.map((s) => {
                const on = s.id === subject;
                const n = count(s.id);
                return (
                  <Pressable
                    key={s.id}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                    aria-selected={on}
                    onPress={() => setSubject(s.id)}
                    style={webTransition('transform, background-color', 160)}
                    className={`min-h-[40px] flex-row items-center gap-1.5 rounded-full border-[1.5px] border-cocoa-900 px-3.5 active:scale-95 ${on ? 'bg-cocoa-900' : 'bg-white active:bg-hive-200'}`}
                  >
                    <Text variant="small" weight="bold" tone={on ? 'white' : 'ink'} className="whitespace-nowrap">
                      {s.label}
                    </Text>
                    {n !== undefined ? (
                      <Text variant="caption" tone={on ? 'white70' : 'muted'}>
                        {n}
                      </Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : (
          <View style={STICKY} className="-mx-1 flex-row flex-wrap items-center gap-3 bg-white px-1 py-2">
            <View className="min-w-0 flex-1">
              <Tabs testID="lesson-tabs" items={subjects.map((s) => ({ ...s, count: count(s.id) }))} value={subject} onChange={setSubject} />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`ตัวกรอง${extra ? ` ใช้อยู่ ${extra}` : ''}`}
              onPress={() => setPopup(currentFilter)}
              testID="lesson-filter"
              className="min-h-[44px] flex-row items-center gap-2 rounded-[12px] border border-cocoa-900 bg-white px-4"
            >
              <Text variant="small" weight="bold">
                ตัวกรอง
              </Text>
              {extra ? (
                <View className="h-6 w-6 items-center justify-center rounded-full bg-cocoa-900">
                  <Text variant="caption" tone="white" weight="bold">
                    {extra}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          </View>
        )}
        {/* Understanding is unknown until the lessons load: a status filter waits for it, and a
            failed load offers a retry instead of showing every lesson as unrated. */}
        {lessons.error ? (
          <ErrorState message={loadErrorMessage(lessons.error, 'โหลดความเข้าใจของแต่ละบทไม่สำเร็จ')} onRetry={lessons.reload} />
        ) : catalogFailed && !guest ? (
          <ErrorState
            message="โหลดรายการบทเรียนล่าสุดไม่สำเร็จ กำลังแสดงรายการพื้นฐาน"
            onRetry={() => {
              reloadCatalog();
              lessons.reload();
            }}
          />
        ) : null}
        {status !== 'any' && !lessons.data ? (
          lessons.loading ? <Loading /> : null
        ) : shown.length ? (
          <View className="flex-row flex-wrap gap-3 md:gap-6">
            {shown.map((l) => (
              <LessonCard
                key={l.id}
                wide
                lesson={l}
                understanding={understanding(l.id)}
                highlightMajor={part.id === 'b' && isMyMajor(l)}
                onLocked={guest ? () => setLocked(l) : undefined}
              />
            ))}
          </View>
        ) : all.length === 0 ? (
          <EmptyState kind="no-results" testID="lessons-none" title="ภาคนี้ยังไม่มีบทเรียน" description="เรากำลังเตรียมเนื้อหาของภาคนี้ แวะกลับมาดูใหม่ได้เร็ว ๆ นี้" />
        ) : (
          <EmptyState
            kind="no-results"
            testID="lessons-empty"
            title="ไม่พบบทที่ตรงกับตัวกรอง"
            description="ลองคำค้นอื่น หรือล้างตัวกรองเพื่อดูบทเรียนทั้งหมด"
            action={<Button variant="outline" size="sm" label="ล้างตัวกรอง" onPress={clearAll} />}
          />
        )}
      </View>
      <LockSheet
        visible={!!locked}
        onClose={() => setLocked(null)}
        title={locked?.title ?? ''}
        returnTo={locked ? `/kru/lesson?id=${locked.id}` : undefined}
      />
      <Popup visible={!!popup} onClose={() => setPopup(null)} title="ตัวกรอง" testID="lesson-filter-popup">
        {popup ? (
          <View className="gap-6">
            <View className="gap-2">
              <Text weight="bold">วิชา</Text>
              <ChoiceChips groupLabel="วิชา" options={subjects.map((s) => s.id)} value={popup.subject} label={(id) => subjects.find((s) => s.id === id)!.label} onChange={(s) => setPopup({ ...popup, subject: s })} testIDPrefix="filter-subject" />
            </View>
            {showTierBar ? (
              <View className="gap-2">
                <Text weight="bold">ประเภทบทเรียน</Text>
                <ChoiceChips
                  groupLabel="ประเภทบทเรียน"
                  options={TIERS.filter((t) => t === 'all' || availableTiers.has(t))}
                  value={popup.tier}
                  label={(t) => TIER_TEXT[t]}
                  onChange={(t) => setPopup({ ...popup, tier: t })}
                  testIDPrefix="filter-tier"
                />
              </View>
            ) : null}
            {part.id === 'b' && learnerMajorId ? (
              <View className="gap-2">
                <Text weight="bold">วิชาเอก</Text>
                <ChoiceChips
                  groupLabel="วิชาเอก"
                  options={['all', 'mine'] as const}
                  value={popup.onlyMyMajor ? 'mine' : 'all'}
                  label={(v) => (v === 'mine' ? 'เฉพาะวิชาเอกของฉัน' : 'ทุกวิชาเอก')}
                  onChange={(v) => setPopup({ ...popup, onlyMyMajor: v === 'mine' })}
                  testIDPrefix="filter-major"
                />
              </View>
            ) : null}
            <View className="gap-2">
              <Text weight="bold">สถานะ</Text>
              <ChoiceChips groupLabel="สถานะ" options={STATUSES} value={popup.status} label={(s) => STATUS_TEXT[s]} onChange={(s) => setPopup({ ...popup, status: s })} testIDPrefix="filter-status" />
            </View>
            <View className="flex-row flex-wrap items-center justify-between gap-3 border-t border-cocoa-200 pt-4">
              <TextLink label="ล้างทั้งหมด" onPress={() => setPopup({ subject: 'all', status: 'any', tier: 'all', onlyMyMajor: false })} />
              <Button
                label={countable(popup.status) ? `แสดง ${all.filter((l) => matches(l, popup)).length} บท` : 'แสดงผล'}
                testID="lesson-filter-apply"
                onPress={() => {
                  setSubject(popup.subject);
                  setStatus(popup.status);
                  setTier(popup.tier);
                  setOnlyMyMajor(popup.onlyMyMajor);
                  setPopup(null);
                }}
              />
            </View>
          </View>
        ) : null}
      </Popup>
    </KruPage>
  );
}

/**
 * "พิมพ์ทั้งชุด": every lesson in this part in one printable file (save as PDF from the print dialog).
 * Paid plans only (L, 2026-12-15); trial learners see why it is locked. Single lessons print from the lesson page.
 */
function PrintAllRow({ partId }: { partId: KruPartId }) {
  const me = useKruMe({ redirect: false, requireProfile: false });
  const [busy, setBusy] = useState<'color' | 'bw' | null>(null);
  if (!me) return null;
  const paid = me.trial.state === 'paid';
  const print = (mode: 'color' | 'bw') => {
    setBusy(mode);
    openPrint({ all: true, part: partId }, mode, me.user.id)
      .then((err) => {
        if (err) showToast(err, 'error');
      })
      .finally(() => setBusy(null));
  };
  return (
    <View className="flex-row flex-wrap items-center gap-2" testID="print-all">
      <Text variant="small" tone="muted">
        {paid ? 'พิมพ์ทั้งชุดภาคนี้ (PDF)' : 'พิมพ์ทั้งชุดภาคนี้ (PDF) สำหรับแพ็กเกจแบบชำระเงิน'}
      </Text>
      {paid ? (
        <>
          <Button variant="outline" size="sm" label="ฉบับสี" busy={busy === 'color'} onPress={() => print('color')} testID="print-all-color" />
          <Button variant="outline" size="sm" label="ฉบับขาวดำ" busy={busy === 'bw'} onPress={() => print('bw')} testID="print-all-bw" />
        </>
      ) : null}
    </View>
  );
}
