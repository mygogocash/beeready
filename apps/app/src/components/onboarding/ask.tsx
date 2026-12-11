import { MascotSay } from '../mascot-say';
import type { BeeMood } from '../mascot.types';
import { T } from '../ui';

/**
 * The bee asking the step's question. Two variants toggled by CSS (`md:`), so the first paint is
 * right on both phone and tablet: a 76 px bee on phone, a 128 px bee with larger text on tablet.
 */
export function Ask({ mood = 'happy', text, testID }: { mood?: BeeMood; text: string; testID?: string }) {
  return (
    <>
      <MascotSay mood={mood} size={76} className="md:hidden" testID={testID}>
        <T className="text-lg font-bold text-navy-900">{text}</T>
      </MascotSay>
      <MascotSay mood={mood} size={128} className="hidden md:flex">
        <T className="text-2xl font-bold text-navy-900">{text}</T>
      </MascotSay>
    </>
  );
}
