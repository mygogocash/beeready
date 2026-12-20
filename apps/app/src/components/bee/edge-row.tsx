import type { ReactNode } from 'react';
import { ScrollView } from 'react-native';

/**
 * A row of cards that slides sideways. On phones it runs to both screen edges (L, 2026-12-20: "fill up all the way to
 * the display edge"), starting in line with the page text; the bottom padding keeps the cards' shadows uncut.
 * The page column pads 16px on phones and 32px from md up.
 */
export function EdgeRow({ children, testID, gap = 'gap-4 md:gap-5' }: { children: ReactNode; testID?: string; gap?: string }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="-mx-4 md:mx-0"
      contentContainerClassName={`${gap} px-4 pb-3 pt-1 md:pl-0 md:pr-4`}
      testID={testID}
    >
      {children}
    </ScrollView>
  );
}
