export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

export interface ShareInput {
  title: string;
  text: string;
  /** Defaults to the app's origin on web; omitted on native. */
  url?: string;
}
