import { router } from 'expo-router';

import { kruApi } from './kru-api';
import { clearStartIntent } from './start-intent';

/** Opens the intro page of the learner's next new ภาค ก set. Full sets lead the list, so a new learner gets the first full set. */
export async function openFirstFullSet(owner: string): Promise<void> {
  clearStartIntent();
  try {
    const { nextSet } = await kruApi.history('a', owner);
    router.replace(nextSet ? `/kru/set?id=${encodeURIComponent(nextSet.id)}` : '/kru/part?id=a');
  } catch {
    // The list could not be loaded: Home always works.
    router.replace('/kru');
  }
}
