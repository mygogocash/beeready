import type { InstallPrompt } from './install.types';

export type { InstallPrompt } from './install.types';

/** Native placeholder: "add to home screen" is a web feature (install.web.ts). */
export function useInstallPrompt(): InstallPrompt {
  return { available: false, prompt: async () => 'unavailable' };
}
