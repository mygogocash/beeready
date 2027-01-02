import { SITE_CONFIG, copyrightLine } from '@beeready/shared';
import { useSyncExternalStore } from 'react';

const never = () => () => {};
const live = () => copyrightLine();
// The exported HTML keeps the year it was built in. The first render in the browser must say the same
// as the HTML (else React throws the page away and draws it again), so both start from the fixed first year.
const exported = () => copyrightLine(SITE_CONFIG.copyrightStartYear);

/** The footer's copyright line, in the visitor's current year. */
export function useCopyrightLine(): string {
  return useSyncExternalStore(never, live, exported);
}
