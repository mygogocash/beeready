import type { ShareInput, ShareOutcome } from './share.types';

export type { ShareInput, ShareOutcome } from './share.types';

/**
 * Web share: the Web Share API when the browser has it (phones, Safari, Edge), otherwise copy
 * "text url" to the clipboard. A user cancelling the share sheet (AbortError) is not an error.
 * Returns what happened so the screen can show "คัดลอกลิงก์แล้ว" only after a copy.
 */
export async function shareText({ title, text, url }: ShareInput): Promise<ShareOutcome> {
  const link = url ?? (typeof location !== 'undefined' ? location.origin : '');
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  if (nav && typeof nav.share === 'function') {
    const data: ShareData = { title, text, url: link || undefined };
    if (!nav.canShare || nav.canShare(data)) {
      try {
        await nav.share(data);
        return 'shared';
      } catch (e) {
        if (isAbort(e)) return 'cancelled';
        // NotAllowedError (no user activation, permissions policy) and the like: copy instead.
      }
    }
  }
  return (await copyText(link ? `${text} ${link}` : text)) ? 'copied' : 'failed';
}

function isAbort(e: unknown): boolean {
  return typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AbortError';
}

/** Clipboard API first (secure contexts), then the old textarea + execCommand('copy') way. */
export async function copyText(value: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // denied or unavailable: fall through
  }
  if (typeof document === 'undefined') return false;
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '0';
  area.style.left = '0';
  area.style.opacity = '0';
  document.body.appendChild(area);
  const selection = document.getSelection();
  const previous = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  area.select();
  area.setSelectionRange(0, value.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  if (previous && selection) {
    selection.removeAllRanges();
    selection.addRange(previous);
  }
  return ok;
}
