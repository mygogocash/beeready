import { useEffect } from 'react';

/**
 * Web and LINE mini app: browsers cannot block screenshots, so this only deters them. The lesson
 * blurs while the tab loses focus or is hidden (screen recorders and snipping tools), right click,
 * drag and text selection are off, and the Print Screen key blanks the page and clears the clipboard.
 * The signed-in learner's name already sits on every exported page as a watermark.
 */
export function useCaptureGuard(): void {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const style = document.createElement('style');
    style.textContent = `
      html.br-guard-blur body { filter: blur(18px); transition: filter .05s; }
      [data-testid="kru-lesson"] { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
      [data-testid="kru-lesson"] img { -webkit-user-drag: none; }
    `;
    document.head.appendChild(style);
    const blur = (on: boolean) => root.classList.toggle('br-guard-blur', on);
    const onVis = () => blur(document.visibilityState !== 'visible');
    const onBlur = () => blur(true);
    const onFocus = () => blur(false);
    const stop = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.('input,textarea,[contenteditable="true"],[data-ink-toolbar]')) return;
      e.preventDefault();
    };
    const onKey = (e: KeyboardEvent) => {
      const mac = e.metaKey && e.shiftKey && ['3', '4', '5'].includes(e.key);
      if (e.key === 'PrintScreen' || e.key === 'Snapshot' || mac) {
        blur(true);
        navigator.clipboard?.writeText('BeeReady').catch(() => undefined);
        setTimeout(() => blur(false), 1500);
      }
    };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    document.addEventListener('contextmenu', stop);
    document.addEventListener('dragstart', stop);
    window.addEventListener('keyup', onKey);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('contextmenu', stop);
      document.removeEventListener('dragstart', stop);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('keydown', onKey);
      root.classList.remove('br-guard-blur');
      style.remove();
    };
  }, []);
}
