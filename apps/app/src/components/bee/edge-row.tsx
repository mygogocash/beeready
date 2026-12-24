import { Children, type ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';

import { InView } from './motion';

/**
 * A row of cards that slides sideways. On phones it runs to both screen edges (L, 2026-12-20: "fill up all the way to
 * the display edge"), starting in line with the page text; the bottom padding keeps the cards' shadows uncut.
 * The page column pads 16px on phones and 32px from md up.
 */
export function EdgeRow({ children, testID, gap = 'gap-4 md:gap-5', bleed = false }: { /** iPad too: the row runs to the screen edges. */ bleed?: boolean; children: ReactNode; testID?: string; gap?: string }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="-mx-4 md:mx-0"
      contentContainerClassName={`${gap} px-4 pb-3 pt-1 ${bleed ? 'md:px-8' : 'md:pl-0 md:pr-4'}`}
      testID={testID}
    >
      {/* Touch screens: each card slides in as the row comes into view, and again as it is swiped into sight. */}
      {Children.map(children, (c) => (c ? <InView kind="slide">{c}</InView> : null))}
      {/* iOS drops a sideways list's end padding: a hair-wide end piece keeps the last card one gap (16px) off the
          screen edge, like the first one (L, 2026-12-21). */}
      {Platform.OS === 'web' ? null : <View style={{ width: 1 }} />}
    </ScrollView>
  );
}
