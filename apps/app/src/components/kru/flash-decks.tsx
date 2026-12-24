import type { KruFlashcard } from '@beeready/shared';
import { View } from 'react-native';

import { Card, EdgeRow, LinkCard, StatusTag, Text } from '@/components/bee';
import { SoonSticker } from '@/components/kru/soon';

/**
 * Flashcard decks (L, 2026-12-19): under the lessons, by subject, then lesson. One deck can be
 * offered in several places (a ภาค page, a subject filter, its lessons) because it names its topics.
 */
export interface FlashDeck {
  id: string;
  subjectId: string;
  subject: string;
  title: string;
  line: string;
  topics: string[];
}

export const FLASH_DECKS: FlashDeck[] = [
  { id: 'math', subjectId: 'a-analysis', subject: 'คิดวิเคราะห์', title: 'สูตรคณิต', line: 'ร้อยละ อัตราส่วน อนุกรม สูตรที่ใช้บ่อย', topics: ['a-analysis-math', 'a-analysis-series', 'a-analysis-tables'] },
  { id: 'grammar', subjectId: 'a-english', subject: 'ภาษาอังกฤษ', title: 'Grammar', line: 'Tense, Passive และโครงสร้างที่ออกบ่อย', topics: ['a-english-grammar'] },
  { id: 'vocab', subjectId: 'a-english', subject: 'ภาษาอังกฤษ', title: 'Vocabulary', line: 'คำศัพท์ราชการและงานครู', topics: ['a-english-vocab'] },
  { id: 'law', subjectId: 'a-teacher', subject: 'ข้าราชการที่ดี', title: 'กฎหมายการศึกษา', line: 'พ.ร.บ. และมาตราที่ต้องจำ', topics: ['a-teacher-law'] },
  { id: 'rules', subjectId: 'a-teacher', subject: 'ข้าราชการที่ดี', title: 'ระเบียบข้าราชการครู', line: 'วินัย การลา และระเบียบสำคัญ', topics: ['a-teacher-rules'] },
  { id: 'ethics', subjectId: 'a-teacher', subject: 'ข้าราชการที่ดี', title: 'จรรยาบรรณครู', line: 'มาตรฐานวิชาชีพที่ออกสอบ', topics: ['a-teacher-ethics'] },
];

function DeckCard({ deck, count }: { deck: FlashDeck; count: number }) {
  const body = (
    <View className="flex-1 gap-1">
      <Text variant="caption" tone="muted">{deck.subject}</Text>
      <Text variant="h4">{deck.title}</Text>
      <Text variant="small" className="flex-1" numberOfLines={3}>{deck.line}</Text>
      {count > 0 ? (
        <View className="mt-3">
          <StatusTag status="neutral" label={`${count} ใบ`} />
        </View>
      ) : null}
    </View>
  );
  return count > 0 ? (
    <LinkCard href={`/kru/flashcards?subject=${deck.subjectId}${deck.topics.length ? `&topic=${deck.topics.join(',')}` : ''}` as never} tone="white" size="box" className="w-[236px] flex-1 md:min-h-[220px] md:w-[260px]" testID={`deck-${deck.id}`} accessibilityLabel={deck.title}>
      {body}
    </LinkCard>
  ) : (
    <Card tone="white" size="box" className="relative w-[236px] flex-1 md:min-h-[220px] md:w-[260px]" testID={`deck-${deck.id}`}>
      <SoonSticker />
      {body}
    </Card>
  );
}

/** A row of decks for the subjects shown (all of a ภาค, or one subject). */
export function FlashDecks({ subjectIds, cards }: { subjectIds: string[]; cards: KruFlashcard[] }) {
  const decks = FLASH_DECKS.filter((d) => subjectIds.includes(d.subjectId));
  if (!decks.length) return null;
  // Cards that name a subject but no lesson yet: one deck per subject, first in the row.
  const whole = subjectIds.flatMap((id) => {
    const n = cards.filter((c) => c.subjectId === id && !c.topicId).length;
    const d = FLASH_DECKS.find((x) => x.subjectId === id);
    return n && d ? [{ deck: { id: `all-${id}`, subjectId: id, subject: d.subject, title: `สรุปแก่น${d.subject}`, line: 'หลักสำคัญที่ต้องจำก่อนสอบ', topics: [] } as FlashDeck, n }] : [];
  });
  return (
    <EdgeRow testID="flash-decks">
      {whole.map(({ deck, n }) => (
        <DeckCard key={deck.id} deck={deck} count={n} />
      ))}
      {decks.map((d) => (
        <DeckCard key={d.id} deck={d} count={cards.filter((c) => c.topicId && d.topics.includes(c.topicId)).length} />
      ))}
    </EdgeRow>
  );
}
