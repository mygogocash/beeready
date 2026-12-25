import { mathRuns } from '@beeready/shared';
import { Fragment } from 'react';
import { Text, type TextProps } from 'react-native';

import { drawMath } from '@/components/math-text';

/**
 * <T> without its built-in `text-base text-ink-900`. On web the generated CSS lists utilities of a
 * kind alphabetically, so those defaults beat text-2xl/3xl/4xl and every colour that sorts before
 * "ink-900" (bad-*, honey-*, ink-300/500/700) when passed to <T>. Always give a size and a colour.
 */
export function Txt({ className = '', ...props }: TextProps & { className?: string }) {
  return <Text className={`font-thai ${className}`} {...props} />;
}

/** RichText (**term** on a honey highlight) built on Txt. */
export function RichTxt({ text, className = '' }: { text: string; className?: string }) {
  return (
    <Txt className={className}>
      {mathRuns(text).map((run, i) =>
        run.highlight ? (
          <Txt key={i} className="rounded bg-honey-200 px-1 font-bold text-navy-900">
            {drawMath(run.parts, className)}
          </Txt>
        ) : (
          <Fragment key={i}>{drawMath(run.parts, className)}</Fragment>
        ),
      )}
    </Txt>
  );
}
