import type { ReactNode } from 'react';

export interface AccordionItemProps {
  /** The always-visible row (a question). */
  title: string;
  /** Shown when the item is open. Always in the page (and the static HTML), only hidden. */
  children: ReactNode;
  testID?: string;
  defaultOpen?: boolean;
}
