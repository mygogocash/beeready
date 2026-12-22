import { useCallback, useState } from 'react';
import { type NativeScrollEvent, type NativeSyntheticEvent, Pressable, Text as RNText, View } from 'react-native';

import { Icon } from '@/components/icons';
import { openLineOa } from '@/lib/support';

import { Sticker } from './art';

/**
 * The three ways to reach the team on LINE (L's picks, 2026-12-22): the question section, the ask
 * bar on its own, and the floating bee. The landing page (public/landing-classic.html) has the same
 * three in plain HTML: change both together. LINE green (#06C755) is only for the LINE button.
 */
const COCOA = '#4A2C1C';
const INK = '#2B1A10';
const LINE_GREEN = '#06C755';

/** "Type your own question | ถามในไลน์": one button; the typing happens in LINE. `text` is typed in for them. */
export function LineAskBar({ text, testID = 'line-ask-bar' }: { text?: string; testID?: string }) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="link"
      accessibilityLabel="พิมพ์คำถามเอง ถามในไลน์"
      onPress={() => openLineOa(text)}
      style={{ borderColor: COCOA }}
      className="min-h-[58px] w-full max-w-[520px] flex-row items-center justify-between self-center rounded-[30px] border-[1.5px] bg-white p-[5px] active:opacity-80"
    >
      <RNText className="flex-1 pl-4 font-body text-[15px] leading-[24px] md:pl-[22px] md:text-[17px]" style={{ color: '#7A6252' }} numberOfLines={1}>
        พิมพ์คำถามเอง
      </RNText>
      <View style={{ backgroundColor: LINE_GREEN }} className="h-[46px] flex-row items-center gap-1.5 rounded-[24px] pl-3 pr-[18px] md:pr-6">
        <Icon name="line" size={28} />
        <RNText className="font-body text-[17px] font-bold leading-[26px] text-white">ถามในไลน์</RNText>
      </View>
    </Pressable>
  );
}

/**
 * The section: tap a ready question (LINE opens with it typed in) or ask your own.
 * `stacked`: always one column, for a page whose own column stays phone-wide (the free exam).
 */
export function LineAsk({ questions, stacked = false, testID = 'line-ask' }: { questions: string[]; stacked?: boolean; testID?: string }) {
  const side = (cls: string) => (stacked ? '' : cls);
  return (
    <View testID={testID} className={`rounded-[30px] bg-hive-200 px-5 pb-[22px] pt-[26px] ${side('md:flex-row md:items-center md:justify-between md:px-9 md:py-9 lg:rounded-[45px] lg:px-[60px] lg:py-12')}`}>
      <View className={`flex-row items-center justify-between ${side('md:flex-col md:items-start md:gap-3.5')}`}>
        <RNText accessibilityRole="header" aria-level={2} style={{ color: INK }} className={`font-head text-[26px] font-bold leading-[36px] ${side('lg:text-[34px] lg:leading-[48px]')}`}>
          {'สงสัยเรื่องไหน\nแตะถามได้เลย'}
        </RNText>
        <View className={side('md:hidden')}>
          <Sticker name="bee-wave" size={104} />
        </View>
        {stacked ? null : (
          <View className="hidden md:flex">
            <Sticker name="bee-wave" size={180} />
          </View>
        )}
      </View>
      <View className={side('md:w-[400px] lg:w-[520px]')}>
        <View className={`mb-6 mr-2 mt-5 items-end gap-3 ${side('md:mt-0 lg:mb-7')}`}>
          {questions.map((q, i) => (
            <Pressable
              key={q}
              testID={`${testID}-${i}`}
              accessibilityRole="link"
              accessibilityLabel={`${q} ถามในไลน์`}
              onPress={() => openLineOa(q)}
              style={{ borderColor: COCOA, borderBottomRightRadius: 5, boxShadow: `0 3px 0 ${COCOA}`, marginRight: i === 1 ? 26 : 0 }}
              className="min-h-[46px] justify-center rounded-[20px] border-[1.5px] bg-white px-[18px] py-2.5 active:bg-hive-100"
            >
              <RNText style={{ color: INK }} className={`font-body text-[16px] font-medium leading-[24px] ${side('lg:text-[18px] lg:leading-[28px]')}`}>
                {q}
              </RNText>
            </Pressable>
          ))}
        </View>
        <LineAskBar testID={`${testID}-own`} />
        <RNText style={{ color: '#5E3B26' }} className="mt-3 text-center font-body text-[14px] leading-[22px]">
          ทีมงานตอบภายใน 1 วันทำการ
        </RNText>
      </View>
    </View>
  );
}

/**
 * When the floating bee shows: it leaves near the end of the page (`end` px from the bottom), where
 * the question section or the footer's LINE button already is. A page that is not scrolled keeps it.
 */
export function useLineBee(end: number) {
  const [hidden, setHidden] = useState(false);
  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      setHidden(contentOffset.y > 80 && contentSize.height - contentOffset.y - layoutMeasurement.height < end);
    },
    [end],
  );
  return { hidden, onScroll };
}

/** The floating bee, bottom right: "ถามทีมงาน" opens LINE. `bottom`: px above the screen's end (over a tab bar). */
export function LineBee({ bottom = 16 }: { bottom?: number }) {
  return (
    <Pressable
      testID="line-bee"
      accessibilityRole="link"
      accessibilityLabel="ถามทีมงานในไลน์"
      onPress={() => openLineOa()}
      style={{ position: 'absolute', right: 16, bottom, zIndex: 20 }}
      className="items-center active:opacity-80"
    >
      <View style={{ marginBottom: -17 }}>
        <Sticker name="bee-ready" size={78} />
      </View>
      <View style={{ borderColor: COCOA, boxShadow: `0 3px 0 ${COCOA}` }} className="h-12 flex-row items-center gap-2 rounded-[16px] border-[1.5px] bg-white pl-[9px] pr-3.5">
        <Icon name="line" size={28} />
        <RNText style={{ color: INK }} className="font-body text-[16px] font-bold leading-[24px]">
          ถามทีมงาน
        </RNText>
      </View>
    </Pressable>
  );
}
