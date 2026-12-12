import { Share } from 'react-native';

/**
 * Share a result. Native: the system share sheet (React Native `Share`). The web version, with the
 * clipboard fallback, is in share.web.ts.
 */
import type { ShareInput, ShareOutcome } from './share.types';

export type { ShareInput, ShareOutcome } from './share.types';

export async function shareText({ title, text, url }: ShareInput): Promise<ShareOutcome> {
  try {
    const res = await Share.share({ title, message: url ? `${text} ${url}` : text });
    return res.action === Share.dismissedAction ? 'cancelled' : 'shared';
  } catch {
    return 'failed';
  }
}

/** Native placeholder: the clipboard is web-only in v1 (share.web.ts). */
export async function copyText(_value: string): Promise<boolean> {
  return false;
}
