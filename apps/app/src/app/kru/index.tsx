import { KRU_CATALOG, gapText, greeting } from '@beeready/shared';
import { Link } from 'expo-router';
import { View } from 'react-native';

import { AnalysisBlock, FocusChips } from '@/components/kru/analysis';
import { CalendarBlock } from '@/components/kru/calendar';
import { KruPage, SectionTitle } from '@/components/kru/page';
import { ErrorState, Loading, T } from '@/components/ui';
import { errorMessage, kruApi } from '@/lib/kru-api';
import { useKruData, useKruMe } from '@/lib/kru-hooks';

/** Home: greeting, focus analysis (all parts vs 60%), the Parts cards and the calendar. */
export default function KruHome() {
  const me = useKruMe();
  const analysis = useKruData(() => kruApi.analysis(), [], { toast: false });
  const calendar = useKruData(() => kruApi.calendar());
  const a = analysis.data?.analysis;
  const focusPart = a?.parts.find((p) => p.partId === a.focusPartId);
  const g = me?.profile ? greeting(me.profile) : null;

  return (
    <KruPage testID="kru-home">
      {g ? (
        <View className="flex-row flex-wrap items-center gap-2">
          <T>{g.hello}</T>
          {g.affirmation ? <T className="font-bold">“{g.affirmation}”</T> : null}
          <Link href="/kru/profile">
            <T className="text-sm underline">{g.affirmation ? 'แก้ไข' : 'เขียนสมุดกำลังใจของคุณ'}</T>
          </Link>
        </View>
      ) : null}

      {analysis.loading && !a ? <Loading /> : null}
      {analysis.error && !a ? <ErrorState message={errorMessage(analysis.error, 'โหลดผลวิเคราะห์ไม่สำเร็จ')} onRetry={analysis.reload} /> : null}
      {a ? (
        <>
          <T className="text-4xl font-bold" testID="focus-headline">
            {analysis.data!.empty ? `ยินดีต้อนรับ ${me?.profile?.nickname ?? ''}` : focusPart ? `ควรเน้น ${focusPart.title} ก่อน` : 'ภาพรวมการเตรียมสอบ'}
          </T>
          <AnalysisBlock
            kicker={`ภาพรวม ${a.overall.partIds.length ? a.parts.filter((p) => a.overall.partIds.includes(p.partId)).map((p) => p.title).join(' + ') : 'ภาค ก. + ข.'}`}
            total={a.overall}
            passPct={a.passPct}
            note={`${a.windowDays ? `เฉลี่ย ${a.windowDays} วันล่าสุด` : 'จากทุกชุดที่ทำ'}${focusPart ? ` · ${focusPart.title} ${gapText(focusPart)}` : ''}`}
            columns={a.parts.map((p) => ({ label: p.title, line: p }))}
            empty={
              analysis.data!.empty ? (
                <View className="gap-3">
                  <T className="text-sm text-white">ยังไม่มีผลวิเคราะห์ ทำแบบฝึกชุดแรกแล้วจะเห็นว่าควรเน้นภาคไหน</T>
                  <Link href="/kru/part?id=a" className="self-start rounded-2xl bg-honey-300 px-4 py-2">
                    <T className="font-bold">เริ่มชุดแรก</T>
                  </Link>
                </View>
              ) : undefined
            }
          />
          <FocusChips items={a.focus} />
        </>
      ) : null}

      <SectionTitle title="Parts" sub="ทุกคนสอบครบทุกภาค เลือกภาคที่จะเรียนหรือฝึก" />
      <View className="flex-row flex-wrap gap-4">
        {KRU_CATALOG.parts.map((p) => (
          <Link key={p.id} href={`/kru/part?id=${p.id}`} className="min-w-[240px] flex-1 gap-2 rounded-[40px] border border-ink-900 p-6" testID={`part-card-${p.id}`}>
            <View className="gap-2">
              <T className="text-2xl font-bold">{p.title}</T>
              <T className="text-sm text-ink-700">{p.subtitle}</T>
              <T className="text-sm underline">{p.contentReady ? 'ไปที่ภาคนี้' : 'เร็ว ๆ นี้'}</T>
            </View>
          </Link>
        ))}
      </View>

      {calendar.data ? <CalendarBlock data={calendar.data} onChanged={calendar.reload} /> : calendar.loading ? <Loading /> : null}
    </KruPage>
  );
}
