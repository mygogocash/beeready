import type { ReactNode } from 'react';
import { View } from 'react-native';

/**
 * A public page's centred column inside the site frame ((site)/_layout.tsx): 1100 px wide, or
 * 760 px for reading pages.
 */
export function PageColumn({ children, width = 'wide', testID }: { children: ReactNode; width?: 'wide' | 'text'; testID?: string }) {
  return (
    <View testID={testID} className={`mx-auto w-full grow px-4 ${width === 'wide' ? 'max-w-[1100px]' : 'max-w-[760px]'}`}>
      {children}
    </View>
  );
}
