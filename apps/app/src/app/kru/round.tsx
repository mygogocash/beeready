import { type Href, Redirect, router } from 'expo-router';
import { useEffect, useState } from 'react';

import { CardRound } from '@/components/kru/card-round';
import { KruPage } from '@/components/kru/page';
import { currentRound, pickRound } from '@/lib/card-round';

/**
 * One round of cards, on its own page so the back button and the back swipe return to the page it was
 * started from (a lesson summary, the flashcards page or the word table). A reload has no cards to
 * show and goes to the flashcards page.
 */
export default function RoundPage() {
  const [round] = useState(currentRound);
  const [cards, setCards] = useState(() => (round ? { n: 1, list: pickRound(round.pool, round.size) } : null));
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!round || !cards) return mounted ? <Redirect href="/kru/flashcards?part=a" /> : null;
  const back = () => (router.canGoBack() ? router.back() : router.replace(round.back.href as Href));
  return (
    <KruPage testID="kru-round">
      <CardRound key={cards.n} title={round.title} unit={round.unit} cards={cards.list} backLabel={round.back.label} next={round.next} onNew={() => setCards({ n: cards.n + 1, list: pickRound(round.pool, round.size) })} onExit={back} />
    </KruPage>
  );
}
