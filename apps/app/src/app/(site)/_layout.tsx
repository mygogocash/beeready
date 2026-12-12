import { Slot, usePathname } from 'expo-router';
import { type ComponentRef, useEffect, useRef } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { SiteFooter } from '@/components/site/site-footer';
import { SiteHeader } from '@/components/site/site-header';

/**
 * The public website (/, /faq, /contact): one scrolling page with the site header, the page in a
 * <main> landmark, and the footer. A route group, so the header and footer are bundled with this
 * layout only and the app screens never download them. /privacy and /terms get the same frame by
 * living in this folder too.
 */
export default function SiteLayout() {
  const pathname = usePathname();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // The frame stays mounted between pages: start each page at the top.
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false });
  }, [pathname]);
  return (
    <SafeAreaView className="flex-1 bg-cream" edges={['top', 'left', 'right']}>
      <ScrollView ref={scroll} className="flex-1" contentContainerClassName="grow">
        <SiteHeader />
        <View role="main" className="w-full grow">
          <Slot />
        </View>
        <SiteFooter />
      </ScrollView>
    </SafeAreaView>
  );
}
