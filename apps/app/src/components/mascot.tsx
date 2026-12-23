import { Sticker, type StickerName } from './bee/art';
import type { BeeMood, BeeProps } from './mascot.types';

const MOOD: Record<BeeMood, StickerName> = {
  happy: 'bee-wave',
  cheer: 'bee-cheer-confetti',
  think: 'bee-thinking',
  sad: 'bee-try-again',
};

/** The BeeReady bee on the older ก.พ. pages, by mood: the same kit drawings the ครูผู้ช่วย pages use. */
export function Bee({ mood = 'happy', size = 72 }: BeeProps) {
  return <Sticker name={MOOD[mood]} size={size} label="ผึ้งน้อย BeeReady" />;
}
