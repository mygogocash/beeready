export interface InstallPrompt {
  /** The browser offered to install the app (beforeinstallprompt: Chrome and Edge, Android and desktop). */
  available: boolean;
  /** Shows the browser's install dialog. */
  prompt: () => Promise<'accepted' | 'dismissed' | 'unavailable'>;
}
