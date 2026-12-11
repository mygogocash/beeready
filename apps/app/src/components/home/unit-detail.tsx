import { type ExamInfo, type PathNode, type SubjectInfo, type UnitInfo, minutesFor, topicTitle } from '@beeready/shared';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { Button, Chip, T } from '@/components/ui';

import { Stars } from './learning-path';

const NOTE: Record<PathNode['state'], string> = {
  done: 'ผ่านแล้ว ทบทวนอีกรอบเพื่อเก็บดาวเพิ่มได้',
  skipped: 'ข้ามมาจากแบบทดสอบวัดระดับ ลองทำเพื่อเก็บดาวได้',
  current: 'บทถัดไปของคุณ พร้อมแล้วเริ่มได้เลย',
  locked: 'ผ่านบทก่อนหน้าก่อน แล้วบทนี้จะปลดล็อก',
};

function Fact({ icon, children }: { icon: 'book' | 'clock' | 'target'; children: string }) {
  return (
    <View className="flex-row items-center gap-1.5 rounded-full bg-cream px-3 py-1">
      <Icon name={icon} size={16} color="#3C4460" />
      <T className="text-sm text-ink-700">{children}</T>
    </View>
  );
}

/**
 * Unit details: the tablet side panel and the phone bottom sheet. `onStart` navigates (the parent
 * closes the sheet first, so the modal never stays over the lesson).
 */
export function UnitDetail({
  exam,
  subject,
  unit,
  index,
  node,
  onStart,
}: {
  exam: ExamInfo;
  subject: SubjectInfo;
  unit: UnitInfo;
  index: number;
  node: PathNode;
  onStart: (unitId: string) => void;
}) {
  const count = unit.questionIds.length;
  const locked = node.state === 'locked';
  const replay = node.state === 'done' || node.state === 'skipped';
  return (
    <View className="gap-3" testID="unit-detail">
      <View className="flex-row flex-wrap items-center gap-2">
        <Chip label={`บทที่ ${index + 1} · ${subject.shortTitle}`} />
        {node.state === 'done' ? <Stars count={node.stars} size={18} /> : null}
        {node.state === 'skipped' ? <Chip label="ข้ามแล้ว" className="bg-honey-100" textClassName="text-honey-700" /> : null}
      </View>
      <View className="gap-1">
        <T className="text-xl font-bold text-navy-900">{unit.title}</T>
        <T className="text-ink-700">{unit.description}</T>
      </View>
      <View className="gap-1.5">
        <T className="text-xs font-bold text-ink-500">หัวข้อในบทนี้</T>
        <View className="flex-row flex-wrap gap-1.5">
          {unit.topicIds.map((id) => (
            <View key={id} className="rounded-full border border-honey-200 bg-honey-50 px-3 py-0.5">
              <T className="text-sm text-navy-800">{topicTitle(exam, id)}</T>
            </View>
          ))}
        </View>
      </View>
      <View className="flex-row flex-wrap gap-2">
        <Fact icon="book">{`${count} ข้อ`}</Fact>
        <Fact icon="clock">{`ราว ${minutesFor(count)} นาที`}</Fact>
        <Fact icon="target">{node.bestPct === null ? 'ยังไม่เคยทำ' : `ดีที่สุด ${node.bestPct}%`}</Fact>
      </View>
      <View className="flex-row items-center gap-2 rounded-2xl bg-navy-50 px-3 py-2">
        <Icon name={locked ? 'lock' : 'info'} size={18} color="#33447A" />
        <T className="flex-1 text-sm text-navy-700">{NOTE[node.state]}</T>
      </View>
      <Button
        testID="unit-detail-start"
        size="lg"
        variant={replay ? 'ghost' : 'primary'}
        disabled={locked}
        label={locked ? 'ยังล็อกอยู่' : replay ? 'ทบทวนอีกครั้ง' : 'เริ่มบทเรียน'}
        icon={<Icon name={locked ? 'lock' : replay ? 'refresh' : 'play'} size={20} color={replay ? '#14224A' : '#fff'} />}
        onPress={() => onStart(unit.id)}
      />
    </View>
  );
}
