import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { Card, Switch, Tabs, Text, TextField } from '@/components/bee';
import { ListHeader } from '@/components/kru/list-header';
import { BackLink, KruPage } from '@/components/kru/page';
import { VOCAB_GROUPS, type VocabWord } from '@/lib/vocab-hub';

/**
 * DESIGN DRAFT (vocab hub, L 2026-12-22): every English word set in one place. The lesson shows the
 * first 20 of each group; this page has the full set, a search box and a hide-meaning switch to self-test.
 */
export default function VocabHubPage() {
  const [group, setGroup] = useState<string>(VOCAB_GROUPS[0]!.id);
  const [q, setQ] = useState('');
  const [hide, setHide] = useState(false);
  const total = VOCAB_GROUPS.reduce((n, g) => n + g.words.length, 0);
  const words: VocabWord[] = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (t) return VOCAB_GROUPS.flatMap((g) => g.words).filter((w) => w.en.toLowerCase().includes(t) || w.th.includes(t));
    return VOCAB_GROUPS.find((g) => g.id === group)?.words ?? [];
  }, [group, q]);

  return (
    <KruPage testID="kru-vocab">
      <BackLink href="/kru/lesson?id=a-en-vocab" label="กลับไปบทเรียน" />
      <ListHeader tag="ภาษาอังกฤษ" count={`${total} คำ`} title="คลังคำศัพท์" sub="ศัพท์ครูและงานราชการที่ออกสอบ แยกเป็นกลุ่ม ค้นหาได้ทั้งอังกฤษและไทย" />
      <TextField value={q} onChange={setQ} placeholder="ค้นหาคำศัพท์ เช่น policy หรือ นโยบาย" testID="vocab-search" />
      {q.trim() ? null : (
        <Tabs testID="vocab-groups" items={VOCAB_GROUPS.map((g) => ({ id: g.id, label: g.title, count: g.words.length }))} value={group} onChange={setGroup} />
      )}
      <View className="flex-row items-center justify-between gap-3">
        <Text variant="small" tone="muted">{q.trim() ? `พบ ${words.length} คำ` : 'คำที่มีจุดสีเหลือง อยู่ในบทเรียนแล้ว'}</Text>
        <View className="flex-row items-center gap-2">
          <Text variant="small" weight="medium">ซ่อนคำแปล</Text>
          <Switch value={hide} onChange={setHide} accessibilityLabel="ซ่อนคำแปล" testID="vocab-hide" />
        </View>
      </View>
      <Card tone="white" size="box" className="gap-0 px-0 py-1" testID="vocab-list">
        {words.map((w, i) => (
          <View key={w.en} className={`flex-row items-center gap-3 px-4 py-3 ${i ? 'border-t border-cocoa-50' : ''}`}>
            <View className={`h-2 w-2 rounded-full ${w.inLesson ? 'bg-hive-500' : 'bg-transparent'}`} />
            <View className="flex-1 flex-row flex-wrap items-baseline gap-x-2">
              <Text variant="body" weight="bold">{w.en}</Text>
              <Text variant="caption" tone="muted">{w.pos}</Text>
            </View>
            <Text variant="body" className={`flex-1 text-right ${hide ? 'opacity-0' : ''}`}>{w.th}</Text>
          </View>
        ))}
      </Card>
    </KruPage>
  );
}
