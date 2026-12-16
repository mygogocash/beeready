import type { MockInfo } from '@beeready/shared';
import { Link } from 'expo-router';
import { View } from 'react-native';

import { Icon } from '@/components/icons';
import { Button, T } from '@/components/ui';
import { useAccess } from '@/lib/access';

/** Home: the timed mock exam, "ข้อสอบเสมือนจริง". */
export function HomeMockCard({ mock }: { mock: MockInfo }) {
  const locked = useAccess()?.mocksLocked ?? false;
  return (
    <View testID="home-mock" className="gap-3 rounded-3xl bg-navy-800 p-5">
      <View className="flex-row items-center gap-3">
        <View className="h-12 w-12 items-center justify-center rounded-2xl bg-navy-600">
          <Icon name="clock" size={26} color="#F5B400" />
        </View>
        <View className="flex-1">
          <T className="text-lg font-bold text-white">ข้อสอบเสมือนจริง</T>
          <T className="text-sm text-navy-100">
            {mock.questionCount} ข้อ · {mock.minutes} นาที (เวลาตามสัดส่วน)
          </T>
        </View>
      </View>
      <T className="text-sm text-navy-100">จับเวลาตามสัดส่วนสอบจริง ดูผลและเฉลยละเอียดเมื่อส่งคำตอบ</T>
      <Link href={locked ? '/account' : `/exam?id=${mock.id}`} asChild>
        <Button
          testID="home-mock-start"
          variant="honey"
          label={locked ? 'ปลดล็อกด้วยแพ็กเกจ' : 'เริ่มทำข้อสอบ'}
          icon={<Icon name={locked ? 'lock' : 'play'} size={18} color="#0C1633" />}
        />
      </Link>
    </View>
  );
}
