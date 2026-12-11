import type { PathNode, SubjectInfo, UnitState } from '@beeready/shared';
import { Link } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/icons';
import { Bee } from '@/components/mascot';
import { T } from '@/components/ui';

/** Horizontal offsets of the gentle zig-zag, repeated down the path. */
const ZIG = [0, 1, 0, -1];
const AMP = 52;

const STATE_LABEL: Record<UnitState, string> = {
  done: 'ผ่านแล้ว',
  skipped: 'ข้ามแล้ว',
  current: 'บทปัจจุบัน',
  locked: 'ล็อกอยู่',
};

export function Stars({ count, size = 16, className = '' }: { count: number; size?: number; className?: string }) {
  return (
    <View className={`flex-row gap-0.5 ${className}`} accessibilityLabel={`${count} ดาว จาก 3`}>
      {[0, 1, 2].map((i) => (
        <Icon key={i} name="star" size={size} color={i < count ? '#F5B400' : '#E6E8EF'} filled />
      ))}
    </View>
  );
}

function NodeFace({ node, selected }: { node: PathNode; selected: boolean }) {
  return (
    <View className={`rounded-full border-[3px] p-1 ${selected ? 'border-navy-300' : 'border-transparent'}`}>
      <NodeDisc node={node} />
    </View>
  );
}

function NodeDisc({ node }: { node: PathNode }) {
  switch (node.state) {
    case 'done':
      return (
        <View className={`h-[68px] w-[68px] items-center justify-center rounded-full border-b-4 border-honey-600 bg-honey-400`}>
          <Icon name="check" size={30} color="#0C1633" />
        </View>
      );
    case 'skipped':
      return (
        <View className={`h-[68px] w-[68px] items-center justify-center rounded-full border-2 border-b-4 border-honey-300 bg-honey-100`}>
          <Icon name="bolt" size={26} color="#B37F00" />
        </View>
      );
    case 'current':
      return (
        <View className={`h-[84px] w-[84px] items-center justify-center rounded-full border-4 border-honey-300 bg-navy-800`}>
          <Icon name="play" size={32} color="#F5B400" />
        </View>
      );
    default:
      return (
        <View className={`h-[68px] w-[68px] items-center justify-center rounded-full border-b-4 border-ink-300 bg-ink-100`}>
          <Icon name="lock" size={24} color="#A6ACBF" />
        </View>
      );
  }
}

/** Dotted trail between two nodes, following the zig-zag. */
function Connector({ from, to, reached }: { from: number; to: number; reached: boolean }) {
  return (
    <View className="h-9 items-center justify-between py-1" aria-hidden>
      {[1, 2, 3].map((k) => (
        <View
          key={k}
          className={`h-2 w-2 rounded-full ${reached ? 'bg-honey-300' : 'bg-ink-100'}`}
          style={{ transform: [{ translateX: from + ((to - from) * k) / 4 }] }}
        />
      ))}
    </View>
  );
}

/**
 * A subject's units as a vertical path. Tapping a node selects it (the parent shows the detail);
 * the current unit also gets a direct "เริ่ม" button (testID unit-start).
 */
export function LearningPath({
  subject,
  nodes,
  selectedId,
  onSelect,
}: {
  subject: SubjectInfo;
  nodes: PathNode[];
  selectedId: string | null;
  onSelect: (unitId: string) => void;
}) {
  const allDone = nodes.length > 0 && nodes.every((n) => n.state === 'done' || n.state === 'skipped');
  const offsets = nodes.map((_, i) => ZIG[i % ZIG.length]! * AMP);
  const endOffset = ZIG[nodes.length % ZIG.length]! * AMP;
  return (
    <View className="items-center py-2" accessibilityLabel={`เส้นทางการเรียน ${subject.title}`}>
      {nodes.map((node, i) => {
        const unit = subject.units[i]!;
        const x = offsets[i]!;
        const next = i + 1 < nodes.length ? nodes[i + 1]! : null;
        const isCurrent = node.state === 'current';
        return (
          <View key={node.unitId} className="w-full items-center">
            <View className="items-center" style={{ transform: [{ translateX: x }] }}>
              {isCurrent ? (
                <Link href={`/lesson?unit=${node.unitId}`} asChild>
                  <Pressable
                    testID="unit-start"
                    accessibilityRole="button"
                    accessibilityLabel={`เริ่มบท ${unit.title}`}
                    className="mb-2 items-center"
                  >
                    <View className="min-h-11 flex-row items-center gap-1.5 rounded-2xl border-b-4 border-honey-600 bg-honey-400 px-5 py-2 active:bg-honey-500">
                      <T className="text-base font-bold text-navy-900">เริ่ม</T>
                      <Icon name="chevron-right" size={18} color="#0C1633" />
                    </View>
                    <View className="h-0 w-0 border-x-[8px] border-t-[8px] border-x-transparent border-t-honey-600" />
                  </Pressable>
                </Link>
              ) : null}
              <View>
                <Pressable
                  testID={`unit-${node.unitId}`}
                  accessibilityRole="button"
                  accessibilityLabel={`บทที่ ${i + 1} ${unit.title}, ${STATE_LABEL[node.state]}${
                    node.stars ? `, ${node.stars} ดาว` : ''
                  }`}
                  onPress={() => onSelect(node.unitId)}
                  className="items-center rounded-full active:opacity-80"
                >
                  <NodeFace node={node} selected={selectedId === node.unitId} />
                </Pressable>
                {isCurrent ? (
                  <View className={`absolute top-1 ${x > 0 ? 'right-full mr-3' : 'left-full ml-3'}`} pointerEvents="none">
                    <Bee mood="cheer" size={60} />
                  </View>
                ) : null}
              </View>
              <View className="mt-1.5 max-w-[190px] items-center">
                <T
                  className={`text-center text-sm font-bold ${node.state === 'locked' ? 'text-ink-500' : 'text-navy-900'}`}
                  numberOfLines={2}
                >
                  {unit.title}
                </T>
                {node.state === 'done' ? <Stars count={node.stars} /> : null}
                {node.state === 'skipped' ? (
                  <View className="mt-0.5 rounded-full bg-honey-100 px-2.5">
                    <T className="text-xs font-bold text-honey-700">ข้ามแล้ว</T>
                  </View>
                ) : null}
              </View>
            </View>
            {next ? (
              <Connector from={x} to={offsets[i + 1]!} reached={next.state !== 'locked'} />
            ) : (
              <Connector from={x} to={endOffset} reached={allDone} />
            )}
          </View>
        );
      })}
      {/* Finish line of the subject. */}
      <View className="items-center" style={{ transform: [{ translateX: endOffset }] }}>
        <View
          className={`h-14 w-14 items-center justify-center rounded-full ${allDone ? 'bg-navy-800' : 'border-2 border-dashed border-ink-300 bg-cream'}`}
        >
          <Icon name="trophy" size={24} color={allDone ? '#F5B400' : '#A6ACBF'} />
        </View>
        <T className="mt-1 text-xs text-ink-500">{allDone ? 'จบวิชานี้แล้ว' : 'จบวิชา'}</T>
      </View>
    </View>
  );
}
