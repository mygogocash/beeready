import { type ExamInfo, type MockInfo, type QuestionPack, type SubjectInfo, isConfirmed } from '@beeready/shared';
import { View } from 'react-native';

import { Icon, type IconName } from '@/components/icons';
import { MascotSay } from '@/components/mascot-say';
import { Button, Card, Chip, IconButton, Screen, T } from '@/components/ui';


/** Before the clock starts: size, time, pass marks and the house rules. */
export function ExamIntro({
  exam,
  mock,
  pack,
  subjects,
  limitSec,
  onStart,
  onClose,
}: {
  exam: ExamInfo;
  mock: MockInfo;
  pack: QuestionPack;
  subjects: readonly SubjectInfo[];
  limitSec: number;
  onStart: () => void;
  onClose: () => void;
}) {
  const count = pack.questions.length || mock.questionCount;
  const minutes = Math.round(limitSec / 60);
  const countsConfirmed = isConfirmed(exam, 'questionCount');
  const minutesConfirmed = isConfirmed(exam, 'realMinutes');
  const timerNote =
    exam.realMinutes && exam.realQuestionCount
      ? `เวลาชุดนี้คิดตามสัดส่วน ${exam.realMinutes} นาทีต่อ ${exam.realQuestionCount} ข้อ${
          countsConfirmed && minutesConfirmed ? '' : ' (ค่าประมาณ เพราะยังไม่ยืนยันจำนวนข้อสอบจริง)'
        }`
      : 'ชุดนี้ใช้เวลาเฉพาะของชุด (ยังไม่ยืนยันเวลาและจำนวนข้อสอบจริง)';
  const rules: { icon: IconName; text: string }[] = [
    { icon: 'lock', text: 'ยังไม่เฉลยระหว่างทำ ดูคำตอบได้หลังกดส่ง' },
    { icon: 'flag', text: 'ทำเครื่องหมายข้อที่อยากกลับมาทวนได้' },
    { icon: 'clock', text: 'หมดเวลาแล้ว ระบบส่งคำตอบให้อัตโนมัติ' },
    { icon: 'target', text: timerNote },
    { icon: 'refresh', text: 'ออกไปก่อนได้ คำตอบยังอยู่ แต่เวลาเดินต่อ' },
  ];
  const totalMarks = subjects.reduce((n, s) => n + s.fullMarks, 0);
  const unconfirmed = 'ยังไม่ยืนยัน';

  return (
    <Screen
      header={
        <View className="flex-row items-center py-2">
          <IconButton testID="exam-close" accessibilityLabel="ปิด" onPress={onClose}>
            <Icon name="close" />
          </IconButton>
        </View>
      }
      footer={<Button testID="exam-start" size="lg" label="เริ่มทำข้อสอบ" icon={<Icon name="play" size={20} color="#fff" filled />} onPress={onStart} />}
    >
      <View className="gap-5 pt-1" testID="exam-intro">
        <View className="gap-2">
          <Chip label="ข้อสอบตัวอย่าง" />
          <T className="text-2xl font-bold text-navy-900">
            {mock.title}
          </T>
          <View className="flex-row items-center gap-2">
            <Icon name="clock" size={20} color="#33447A" />
            <T testID="exam-intro-meta" className="text-lg font-bold text-navy-700">{`${count} ข้อ · ${minutes} นาที`}</T>
          </View>
        </View>

        <Card className="gap-3">
          <T className="font-bold text-navy-900">ในชุดนี้มี</T>
          {subjects.map((s) => {
            const n = pack.questions.filter((q) => q.subjectId === s.id).length;
            return (
              <View key={s.id} className="flex-row items-center gap-3">
                <View className="h-2.5 w-2.5 rounded-full bg-honey-400" />
                <T className="flex-1 text-ink-900">{s.title}</T>
                <T className="text-sm text-ink-500">{`${n} ข้อ · ผ่าน ${s.passPct}%`}</T>
              </View>
            );
          })}
          <View className="rounded-2xl bg-navy-50 px-3 py-2">
            <T className="text-sm text-navy-800">เกณฑ์ ก.พ.: ต้องผ่านทุกวิชาในการสอบครั้งเดียวกัน</T>
          </View>
        </Card>

        <Card className="gap-2" testID="exam-real-format">
          <T className="font-bold text-navy-900">รูปแบบสอบจริง</T>
          <T className="text-sm text-ink-700">{`คะแนนเต็ม ${totalMarks}: ${subjects.map((s) => `${s.shortTitle} ${s.fullMarks}`).join(' · ')}`}</T>
          {exam.realMinutes ? (
            <T className="text-sm text-ink-700">
              {`เวลาสอบ ${exam.realMinutes / 60} ชั่วโมงต่อรอบ${minutesConfirmed ? '' : ` (${unconfirmed})`}`}
            </T>
          ) : null}
          <T testID="exam-real-counts" className="text-sm text-ink-700">
            {`จำนวนข้อ ${subjects.map((s) => s.questionCount).join('/')} ข้อ${countsConfirmed ? '' : ` (${unconfirmed} ไม่มีในประกาศ)`}`}
          </T>
          <T className="text-xs text-ink-500">คะแนนและเวลาสอบตามประกาศรับสมัครสอบ e-Exam ปี 2570 ของสำนักงาน ก.พ.</T>
        </Card>

        <Card className="gap-3">
          <T className="font-bold text-navy-900">กติกาเหมือนสอบจริง</T>
          {rules.map((r) => (
            <View key={r.icon} className="flex-row items-start gap-3">
              <View className="h-9 w-9 items-center justify-center rounded-xl bg-honey-50">
                <Icon name={r.icon} size={20} color="#B37F00" />
              </View>
              <T className="flex-1 pt-1 text-ink-700">{r.text}</T>
            </View>
          ))}
        </Card>

        <MascotSay mood="happy" size={72}>
          <T className="font-bold text-navy-900">หายใจลึก ๆ ทำข้อที่มั่นใจก่อน แล้วค่อยกลับมาทวนนะ</T>
        </MascotSay>
      </View>
    </Screen>
  );
}
