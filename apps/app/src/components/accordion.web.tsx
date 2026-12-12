import { Icon } from './icons';
import type { AccordionItemProps } from './accordion.types';
import { T } from './ui';

export type { AccordionItemProps } from './accordion.types';

/**
 * One accordion row on web: a native <details>/<summary>. It works before React hydrates and
 * without JavaScript, the browser handles the keyboard and announces expanded/collapsed, and the
 * answer is in the static HTML for search engines even while closed.
 */
export function AccordionItem({ title, children, testID, defaultOpen }: AccordionItemProps) {
  return (
    <details
      data-testid={testID}
      open={defaultOpen}
      className="group rounded-2xl border border-ink-100 bg-white open:border-honey-300"
    >
      <summary
        data-testid={testID ? `${testID}-toggle` : undefined}
        className="flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl px-4 py-3 hover:bg-honey-50"
      >
        <T className="flex-1 font-bold text-navy-900">{title}</T>
        <span className="block shrink-0 transition-transform group-open:rotate-90" aria-hidden="true">
          <Icon name="chevron-right" size={20} color="#33447A" />
        </span>
      </summary>
      <div data-testid={testID ? `${testID}-body` : undefined} className="px-4 pb-4">
        {children}
      </div>
    </details>
  );
}
