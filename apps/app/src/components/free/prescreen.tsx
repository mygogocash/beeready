import { FREE_ATTEMPTS, FREE_EDUCATION, FREE_MAJORS, FREE_NICKNAME_MAX, type FreePlayerProfile } from '@beeready/shared';
import { useState } from 'react';
import { Pressable, TextInput, useWindowDimensions, View } from 'react-native';

import { Sticker } from '@/components/bee';
import { T } from '@/components/free/text';
import { useCookieCardSpace } from '@/lib/cookie-card';

import { FreeButton } from './parts';
import { C } from './tokens';

type Step = { key: keyof FreePlayerProfile; title: string; sub: string; options?: readonly string[] };

const STEPS: Step[] = [
  { key: 'nickname', title: 'ชื่อเล่นของคุณ', sub: 'ใช้โชว์ในตารางอันดับ' },
  { key: 'education', title: 'จบการศึกษาระดับไหน', sub: 'แตะเลือกแล้วไปข้อต่อไปเลย', options: FREE_EDUCATION },
  { key: 'major', title: 'วิชาเอกอะไร', sub: 'แตะเลือกแล้วไปข้อต่อไปเลย', options: FREE_MAJORS },
  { key: 'attempt', title: 'สอบครูผู้ช่วยครั้งที่เท่าไร', sub: 'แตะเลือกแล้วเริ่มทำข้อสอบเลย', options: FREE_ATTEMPTS },
];

/**
 * Prescreen, approved pick B (L, 2026-12-19): one question per screen with a 1 / 4 progress line,
 * big one-tap choices that move on by themselves, and "ข้ามข้อนี้" under every question.
 */
export function Prescreen({ onDone }: { onDone: (p: FreePlayerProfile) => void }) {
  const narrow = useWindowDimensions().width < 700;
  // The cookie card is open over the bottom: "skip" moves up beside the counter, and the choices can scroll clear of the card.
  const card = useCookieCardSpace();
  const top = card > 0 && narrow;
  const [i, setI] = useState(0);
  const [p, setP] = useState<FreePlayerProfile>({});
  const [name, setName] = useState('');
  const step = STEPS[i]!;
  const next = (patch: FreePlayerProfile) => {
    const out = { ...p, ...patch };
    setP(out);
    if (i === STEPS.length - 1) onDone(out);
    else setI(i + 1);
  };
  const two = (step.options?.length ?? 0) > 4;
  const skip = (
    <Pressable accessibilityRole="button" onPress={() => next({})} testID="free-pre-skip" className={`min-h-[48px] justify-center px-4 ${top ? '-my-3' : ''}`}>
      <T className="text-[17px] font-bold underline" style={{ color: C.cocoa }}>
        ข้ามข้อนี้
      </T>
    </Pressable>
  );
  return (
    <View className="mx-auto w-full max-w-[568px] flex-1 pb-6" style={card > 0 ? { paddingBottom: card + 12 } : undefined} testID="free-prescreen">
      <View className="mt-4 flex-row items-center justify-between">
        <T className="text-[17px] font-bold" style={{ color: C.cocoa }}>
          ขอรู้จักกันหน่อย
        </T>
        <View className="flex-row items-center">
          {top ? skip : null}
          <T className="text-[17px] font-bold" style={{ color: C.cocoa }} testID="free-prescreen-count">
            {i + 1} / {STEPS.length}
          </T>
        </View>
      </View>
      <View className="mt-2.5 h-2 overflow-hidden rounded-full" style={{ backgroundColor: '#EADBBE' }}>
        <View className="h-full rounded-full" style={{ backgroundColor: C.cocoa, width: `${((i + 1) / STEPS.length) * 100}%` }} />
      </View>
      <View className="my-auto items-center py-6">
        <Sticker name="bee-wave" size={top ? 72 : narrow ? 120 : 150} />
        <T className="mt-2 text-center text-2xl font-bold leading-tight md:text-[32px]" style={{ color: C.cocoa }} accessibilityRole="header">
          {step.title}
        </T>
        <T className="mt-2 text-center text-base md:text-lg" style={{ color: C.cocoa }}>
          {step.sub}
        </T>
        {step.options ? (
          <View className={`mt-7 w-full ${two ? 'flex-row flex-wrap justify-between gap-y-3' : 'gap-3'}`}>
            {step.options.map((o) => {
              const on = p[step.key] === o;
              return (
                <Pressable
                  key={o}
                  accessibilityRole="button"
                  onPress={() => next({ [step.key]: o } as FreePlayerProfile)}
                  testID={`free-pre-${step.key}-${o}`}
                  style={[{ borderColor: C.cocoa, backgroundColor: on ? C.skyPale : '#fff' }, two ? { width: '48.4%' } : null]}
                  className="items-center rounded-[18px] border-[1.5px] px-5 py-[18px] md:py-[22px]"
                >
                  <T className={`text-[17px] ${on ? 'font-bold' : 'font-medium'}`} style={{ color: C.cocoa }}>
                    {o}
                  </T>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <View className="mt-7 w-full gap-3">
            <TextInput
              value={name}
              onChangeText={setName}
              maxLength={FREE_NICKNAME_MAX}
              placeholder="เช่น มายด์"
              placeholderTextColor="#b3a495"
              accessibilityLabel="ชื่อเล่น"
              testID="free-pre-nickname"
              onSubmitEditing={() => next({ nickname: name.trim() || undefined })}
              style={{ borderColor: C.cocoa, color: C.cocoa, fontFamily: 'Sarabun', fontWeight: '500', fontSize: 17, textAlign: 'center' }}
              className="rounded-[18px] border-[1.5px] bg-white px-4 py-[18px]"
            />
            <FreeButton label="ต่อไป" onPress={() => next({ nickname: name.trim() || undefined })} disabled={!name.trim()} testID="free-pre-next" className="w-full" />
          </View>
        )}
      </View>
      {top ? null : <View className="items-center pb-2">{skip}</View>}
    </View>
  );
}
