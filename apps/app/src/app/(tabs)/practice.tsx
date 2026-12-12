import { formatThaiDate, reviewMinutes, topicTitle, weakestTopics } from '@beeready/shared';
import { Link } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Bar } from '@/components/home/bar';
import { CardsSkeleton } from '@/components/home/skeleton';
import { Icon, type IconName } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { Button, Screen, T } from '@/components/ui';
import { findMock, getExam } from '@/lib/content';
import { useStore } from '@/lib/store';

/** Practice tab (ฝึก): mistake review, quick practice, weak-topic drill, mock exams and recent mock results. */
export default function Practice() {
  const hydrated = useStore((s) => s.hydrated);
  return (
    <Screen inTabs width="wide" testID="practice">
      {hydrated ? <PracticeContent /> : <CardsSkeleton count={4} />}
    </Screen>
  );
}

/** One cell of the two-column tablet grid. */
function Cell({ children, full = false }: { children: ReactNode; full?: boolean }) {
  return <View className={`mb-4 w-full px-2 ${full ? '' : 'md:w-1/2'}`}>{children}</View>;
}

function CardHead({ icon, tint, title, sub }: { icon: IconName; tint: string; title: string; sub: string }) {
  return (
    <View className="flex-row items-center gap-3">
      <View className={`h-12 w-12 items-center justify-center rounded-2xl ${tint}`}>
        <Icon name={icon} size={24} color="#14224A" />
      </View>
      <View className="flex-1">
        <T className="text-lg font-bold text-navy-900">{title}</T>
        <T className="text-sm text-ink-500">{sub}</T>
      </View>
    </View>
  );
}

const CARD = 'h-full gap-4 rounded-3xl border border-ink-100 bg-white p-5';

function PracticeContent() {
  const profile = useStore((s) => s.profile);
  const summary = useStore((s) => s.summary);
  const results = useStore((s) => s.results);
  const exam = getExam(profile?.examId);
  const weak = weakestTopics(summary.topics, 3);
  const mocks = exam.mocks ?? [];
  const { due, queued, nextDueDay, learned } = summary.review;
  const reviewSub =
    due > 0
      ? `ถึงรอบทบทวน ${due} ข้อ · ราว ${reviewMinutes(due)} นาที`
      : queued > 0 && nextDueDay
        ? `รอบถัดไป ${formatThaiDate(nextDueDay)} · รอทบทวน ${queued} ข้อ`
        : 'ข้อที่ตอบผิดจะกลับมาให้ทบทวนที่นี่';

  return (
    <View className="gap-4 pt-4">
      <View className="flex-row items-center gap-3 px-1">
        <View className="flex-1">
          <T className="text-2xl font-bold text-navy-900">ฝึกซ้อม</T>
          <T className="text-sm text-ink-500">เลือกแบบที่เหมาะกับเวลาที่มี</T>
        </View>
        <Bee mood="happy" size={64} />
      </View>

      <View className="-mx-2 flex-row flex-wrap">
        <Cell full>
          <View
            // Swap the colours rather than add to them: in the generated CSS bg-white beats bg-honey-50.
            className={due > 0 ? CARD.replace('border-ink-100 bg-white', 'border-honey-200 bg-honey-50') : CARD}
            testID="practice-review"
          >
            <CardHead icon="refresh" tint="bg-honey-100" title="ทบทวนข้อที่ผิด" sub={reviewSub} />
            <T className="text-sm text-ink-700">
              {`ตอบถูกแล้วจะเว้นไปทบทวนอีกใน 1 และ 3 วัน ถูก 3 ครั้งติดกันถือว่าจำได้แล้ว${learned > 0 ? ` · จำได้แล้ว ${learned} ข้อ` : ''}`}
            </T>
            {due > 0 ? (
              <Link href="/review" asChild>
                <Button
                  testID="practice-review-start"
                  variant="honey"
                  label="เริ่มทบทวน"
                  icon={<Icon name="play" size={18} color="#0C1633" />}
                  className="md:self-start md:min-w-[220px]"
                />
              </Link>
            ) : (
              <Button
                testID="practice-review-start"
                variant="ghost"
                label="ยังไม่มีข้อที่ถึงรอบ"
                disabled
                className="md:self-start md:min-w-[220px]"
              />
            )}
          </View>
        </Cell>

        <Cell>
          <View className={CARD}>
            <CardHead icon="bolt" tint="bg-honey-100" title="ฝึกเร็ว 10 ข้อ" sub="สุ่มจากทุกวิชา ใช้เวลาราว 10 นาที" />
            <View className="flex-1" />
            <Link href="/lesson?mode=quick" asChild>
              <Button testID="practice-quick" label="เริ่มฝึกเร็ว" icon={<Icon name="play" size={18} color="#fff" />} />
            </Link>
          </View>
        </Cell>

        <Cell>
          <View className={CARD}>
            <CardHead icon="target" tint="bg-bad-50" title="ฝึกจุดอ่อน" sub="ข้อสอบจากหัวข้อที่ยังพลาดบ่อย" />
            {weak.length ? (
              <View className="gap-2.5">
                {weak.map((t) => {
                  const pct = t.attempts ? Math.round((t.correct / t.attempts) * 100) : 0;
                  return (
                    <View key={t.topicId} className="gap-1">
                      <View className="flex-row items-baseline justify-between gap-2">
                        <T className="shrink text-sm text-ink-900" numberOfLines={1}>
                          {topicTitle(exam, t.topicId)}
                        </T>
                        <T className="text-sm font-bold text-ink-700">ถูก {pct}%</T>
                      </View>
                      <Bar value={pct / 100} barClassName={pct < 50 ? 'bg-bad-500' : 'bg-honey-400'} />
                    </View>
                  );
                })}
              </View>
            ) : (
              <View className="flex-row items-center gap-2 rounded-2xl bg-cream px-3 py-2">
                <Icon name="info" size={18} color="#687089" />
                <T className="flex-1 text-sm text-ink-700">ทำแบบฝึกหัดก่อน แล้วระบบจะหาจุดอ่อนให้</T>
              </View>
            )}
            <View className="flex-1" />
            {weak.length ? (
              <Link href={`/lesson?topics=${weak.map((t) => t.topicId).join(',')}`} asChild>
                <Button testID="practice-weak" variant="ghost" label="ฝึกจุดอ่อน" icon={<Icon name="target" size={18} />} />
              </Link>
            ) : (
              <Button testID="practice-weak" variant="ghost" label="ฝึกจุดอ่อน" disabled icon={<Icon name="target" size={18} />} />
            )}
          </View>
        </Cell>

        {mocks.map((m) => (
          <Cell key={m.id}>
            <View className={CARD} testID={`mock-card-${m.id}`}>
              <CardHead icon="clock" tint="bg-navy-50" title={m.title} sub={`${m.questionCount} ข้อ · ${m.minutes} นาที (เวลาตามสัดส่วน)`} />
              <View className="gap-1.5">
                <Bullet>จับเวลาตามสัดส่วนสอบจริง</Bullet>
                <Bullet>ไม่มีเฉลยระหว่างทำ ดูเฉลยได้หลังส่ง</Bullet>
                <Bullet>ผ่านเมื่อได้ถึงเกณฑ์ทุกวิชา</Bullet>
              </View>
              <View className="flex-1" />
              <Link href={`/exam?id=${m.id}`} asChild>
                <Button testID={`mock-start-${m.id}`} variant="honey" label="เริ่มทำข้อสอบ" icon={<Icon name="play" size={18} color="#0C1633" />} />
              </Link>
            </View>
          </Cell>
        ))}

        <Cell>
          <View className={CARD} testID="recent-mocks">
            <CardHead icon="trophy" tint="bg-honey-50" title="ผลสอบล่าสุด" sub="ข้อสอบเสมือนจริงที่ทำไปแล้ว" />
            {summary.recentMocks.length ? (
              <View>
                {summary.recentMocks.map((m, i) => {
                  const title = findMock(exam, m.setId)?.title ?? 'ข้อสอบเสมือนจริง';
                  const row = (
                    <View className={`min-h-12 flex-row items-center gap-3 py-2 ${i ? 'border-t border-ink-100' : ''}`}>
                      <View className="flex-1">
                        <T className="text-sm font-bold text-ink-900" numberOfLines={1}>
                          {title}
                        </T>
                        <T className="text-xs text-ink-500">
                          {formatThaiDate(m.day)} · {m.correct}/{m.total} ข้อ
                        </T>
                      </View>
                      <T className="text-lg font-bold text-navy-900">{m.pct}%</T>
                      {results[m.id] ? <Icon name="chevron-right" size={18} color="#687089" /> : null}
                    </View>
                  );
                  return results[m.id] ? (
                    <Link key={m.id} href={`/results?id=${m.id}`} asChild>
                      <Pressable accessibilityRole="link" accessibilityLabel={`ดูผล ${title} ${m.pct}%`} className="active:opacity-70">
                        {row}
                      </Pressable>
                    </Link>
                  ) : (
                    <View key={m.id}>{row}</View>
                  );
                })}
              </View>
            ) : (
              <T className="text-sm text-ink-500">ยังไม่มีผลสอบ ลองทำข้อสอบเสมือนจริงสักชุด แล้วผลจะแสดงที่นี่</T>
            )}
          </View>
        </Cell>
      </View>
    </View>
  );
}

function Bullet({ children }: { children: string }) {
  return (
    <View className="flex-row items-center gap-2">
      <Icon name="check" size={16} color="#12805C" />
      <T className="flex-1 text-sm text-ink-700">{children}</T>
    </View>
  );
}
