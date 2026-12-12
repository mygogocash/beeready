import { splitHighlights } from '@beeready/shared';
import { Text, type TextProps } from 'react-native';

import { useThaiHints, withThaiHints } from '@/lib/thai-text';

/**
 * <T> without its built-in `text-base text-ink-900`. On web the generated CSS lists utilities of a
 * kind alphabetically, so those defaults beat text-2xl/3xl/4xl and every colour that sorts before
 * "ink-900" (bad-*, honey-*, ink-300/500/700) when passed to <T>. Always give a size and a colour.
 */
export function Txt({ className = '', children, ...props }: TextProps & { className?: string }) {
  const hints = useThaiHints();
  return (
    <Text className={`font-thai ${className}`} {...props}>
      {withThaiHints(children, hints)}
    </Text>
  );
}

/** RichText (**term** on a honey highlight) built on Txt (which adds the Thai line-break hints). */
export function RichTxt({ text, className = '' }: { text: string; className?: string }) {
  return (
    <Txt className={className}>
      {splitHighlights(text).map((run, i) =>
        run.highlight ? (
          <Txt key={i} className="rounded bg-honey-200 px-1 font-bold text-navy-900">
            {run.text}
          </Txt>
        ) : (
          run.text
        ),
      )}
    </Txt>
  );
}
