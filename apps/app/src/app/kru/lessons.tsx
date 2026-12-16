import { KRU_CATALOG, type KruLessonInfo, type KruPartId, attemptPct, kruPart, lessonsOf } from '@beeready/shared';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, View, type ViewStyle } from 'react-native';

import { Button, ChoiceChips, EmptyState, ErrorState, Loading, PASS_PCT_DEFAULT, Popup, Tabs, Text, TextField, TextLink } from '@/components/bee';

import { LessonCard } from '@/components/kru/lesson-card';
import { BackLink, KruPage, SectionTitle } from '@/components/kru/page';
import { PartBanner } from '@/components/kru/part-banner';
import { kruApi, loadErrorMessage } from '@/lib/kru-api';
import { useKruMe, useKruOwnedData } from '@/lib/kru-hooks';
import { openPrint } from '@/lib/kru-print';
import { showToast } from '@/lib/kru-toast';

/**
 * All lessons of a part. Search and filters follow the picked "Airbnb" option: a search box, subject
 * chips with live counts that stay on screen while scrolling, and a filter popup whose button says how
 * many lessons it will show ("แสดง 4 บท") before it is applied.
 */
type Status = 'any' | 'unrated' | 'below' | 'understood';
const STATUSES: readonly Status[] = ['any', 'unrated', 'below', 'understood'];
const STATUS_TEXT: Record<Status, string> = {
  any: 'ทั้งหมด',
  unrated: 'ยังไม่ประเมิน',
  below: `เข้าใจต่ำกว่า ${PASS_PCT_DEFAULT}%`,
  understood: `เข้าใจแล้ว ${PASS_PCT_DEFAULT}% ขึ้นไป`,
};

/** Sticks the chip bar to the top of the scrolling page (web); plain on native. */
const STICKY: ViewStyle = Platform.OS === 'web' ? ({ position: 'sticky', top: 0, zIndex: 5 } as unknown as ViewStyle) : {};

export default function AllLessons() {
  const { part: partParam } = useLocalSearchParams<{ part?: string }>();
  const part = kruPart(KRU_CATALOG, partParam ?? 'a') ?? kruPart(KRU_CATALOG, 'a')!;
  const [subject, setSubject] = useState('all');
  const [status, setStatus] = useState<Status>('any');
  const [query, setQuery] = useState('');
  const [popup, setPopup] = useState<{ subject: string; status: Status } | null>(null);
  const lessons = useKruOwnedData((o) => kruApi.lessons(o), [], { toast: false });
  const analysis = useKruOwnedData((o) => kruApi.analysis(o));
  const all = lessonsOf(KRU_CATALOG, part.id as KruPartId);
  const latest = analysis.data?.latestFull[part.id] ?? null;
  const understanding = (id: string) => lessons.data?.understanding[id] ?? null;

  const matches = (l: KruLessonInfo, f: { subject: string; status: Status }) => {
    if (f.subject !== 'all' && l.subjectId !== f.subject) return false;
    const q = query.trim().toLowerCase();
    if (q && !`${l.title} ${l.description}`.toLowerCase().includes(q)) return false;
    const u = understanding(l.id);
    if (f.status === 'unrated') return u === null;
    if (f.status === 'below') return u !== null && u < PASS_PCT_DEFAULT;
    if (f.status === 'understood') return u !== null && u >= PASS_PCT_DEFAULT;
    return true;
  };
  const shown = all.filter((l) => matches(l, { subject, status }));
  // Chip counts follow the search and status, so a chip never promises lessons it won't show.
  // With a status filter the counts need the ratings: none shown until they load (an empty map
  // that loaded fine counts every lesson as unrated).
  const countable = (st: Status) => st === 'any' || !!lessons.data;
  const count = (s: string) => (countable(status) ? all.filter((l) => matches(l, { subject: s, status })).length : undefined);
  const extra = status !== 'any' ? 1 : 0;
  const subjects = [{ id: 'all', label: 'All' }, ...part.subjects.map((x) => ({ id: x.id, label: x.shortTitle }))];
  const clearAll = () => {
    setSubject('all');
    setStatus('any');
    setQuery('');
  };

  return (
    <KruPage testID="kru-lessons">
      <BackLink href={`/kru/part?id=${part.id}`} label="Back" />
      <PartBanner partId={part.id} latestPct={latest ? attemptPct(latest) : null} />
      <SectionTitle title="All Lessons" sub={`บทเรียนทั้งหมดของ ${part.title}`} />
      <PrintAllRow />
      {/* One block, so the sticky bar has the whole list to stick across. */}
      <View className="gap-5">
        <TextField value={query} onChange={setQuery} placeholder="ค้นหาชื่อบท หรือคำสำคัญ" accessibilityLabel="ค้นหาบทเรียน" testID="lesson-search" className="max-w-[520px]" />
        <View style={STICKY} className="-mx-1 flex-row flex-wrap items-center gap-3 bg-white px-1 py-2">
          <View className="min-w-0 flex-1">
            <Tabs testID="lesson-tabs" items={subjects.map((s) => ({ ...s, count: count(s.id) }))} value={subject} onChange={setSubject} />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`ตัวกรอง${extra ? ` ใช้อยู่ ${extra}` : ''}`}
            onPress={() => setPopup({ subject, status })}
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
        {/* Understanding is unknown until the lessons load: a status filter waits for it, and a
            failed load offers a retry instead of showing every lesson as unrated. */}
        {lessons.error ? <ErrorState message={loadErrorMessage(lessons.error, 'โหลดความเข้าใจของแต่ละบทไม่สำเร็จ')} onRetry={lessons.reload} /> : null}
        {status !== 'any' && !lessons.data ? (
          lessons.loading ? <Loading /> : null
        ) : shown.length ? (
          <View className="flex-row flex-wrap gap-5 md:gap-6">
            {shown.map((l) => (
              <LessonCard key={l.id} wide lesson={l} understanding={understanding(l.id)} />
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
      <Popup visible={!!popup} onClose={() => setPopup(null)} title="ตัวกรอง" testID="lesson-filter-popup">
        {popup ? (
          <View className="gap-6">
            <View className="gap-2">
              <Text weight="bold">วิชา</Text>
              <ChoiceChips groupLabel="วิชา" options={subjects.map((s) => s.id)} value={popup.subject} label={(id) => subjects.find((s) => s.id === id)!.label} onChange={(s) => setPopup({ ...popup, subject: s })} testIDPrefix="filter-subject" />
            </View>
            <View className="gap-2">
              <Text weight="bold">ความเข้าใจ</Text>
              <ChoiceChips groupLabel="ความเข้าใจ" options={STATUSES} value={popup.status} label={(s) => STATUS_TEXT[s]} onChange={(s) => setPopup({ ...popup, status: s })} testIDPrefix="filter-status" />
            </View>
            <View className="flex-row flex-wrap items-center justify-between gap-3 border-t border-cocoa-200 pt-4">
              <TextLink label="ล้างทั้งหมด" onPress={() => setPopup({ subject: 'all', status: 'any' })} />
              <Button
                label={countable(popup.status) ? `แสดง ${all.filter((l) => matches(l, popup)).length} บท` : 'แสดงผล'}
                testID="lesson-filter-apply"
                onPress={() => {
                  setSubject(popup.subject);
                  setStatus(popup.status);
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
 * "พิมพ์ทั้งชุด": every lesson in one printable file (save as PDF from the print dialog). Paid plans
 * only (L, 2026-12-15); trial learners see why it is locked. Single lessons print from the lesson page.
 */
function PrintAllRow() {
  const me = useKruMe({ redirect: false, requireProfile: false });
  const [busy, setBusy] = useState<'color' | 'bw' | null>(null);
  if (!me) return null;
  const paid = me.trial.state === 'paid';
  const print = (mode: 'color' | 'bw') => {
    setBusy(mode);
    openPrint({ all: true }, mode, me.user.id)
      .then((err) => {
        if (err) showToast(err, 'error');
      })
      .finally(() => setBusy(null));
  };
  return (
    <View className="flex-row flex-wrap items-center gap-2" testID="print-all">
      <Text variant="small" tone="muted">
        {paid ? 'พิมพ์ทั้งชุด (PDF ทุกบท)' : 'พิมพ์ทั้งชุด (PDF ทุกบท) สำหรับแพ็กเกจแบบชำระเงิน'}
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
