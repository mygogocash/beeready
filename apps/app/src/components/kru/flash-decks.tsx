import type { KruFlashcard } from '@beeready/shared';
import { ScrollView, View } from 'react-native';

import { Card, LinkCard, StatusTag, Text } from '@/components/bee';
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
    <LinkCard href={`/kru/flashcards?subject=${deck.subjectId}&topic=${deck.topics.join(',')}` as never} tone="white" size="box" className="min-h-[220px] w-[260px]" testID={`deck-${deck.id}`} accessibilityLabel={deck.title}>
      {body}
    </LinkCard>
  ) : (
    <Card tone="white" size="box" className="relative min-h-[220px] w-[260px]" testID={`deck-${deck.id}`}>
      <SoonSticker />
      {body}
    </Card>
  );
}

/** A row of decks for the subjects shown (all of a ภาค, or one subject). */
export function FlashDecks({ subjectIds, cards }: { subjectIds: string[]; cards: KruFlashcard[] }) {
  const decks = FLASH_DECKS.filter((d) => subjectIds.includes(d.subjectId));
  if (!decks.length) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerClassName="gap-5 pb-2 pr-4" testID="flash-decks">
      {decks.map((d) => (
        <DeckCard key={d.id} deck={d} count={cards.filter((c) => c.topicId && d.topics.includes(c.topicId)).length} />
      ))}
    </ScrollView>
  );
}
