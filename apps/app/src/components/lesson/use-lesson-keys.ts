import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/**
 * Web keyboard shortcuts for practice: the handler gets the key ("1"-"4", "Enter") and returns
 * true when it used it. Ignored while typing in a field, with modifier keys and on auto-repeat.
 * Enter on a focused button or choice is left to that control (Pressable activates it).
 */
export function useLessonKeys(handler: (key: string) => boolean) {
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      if (e.key === 'Enter' && target?.closest('button, a, [role="button"], [role="radio"], [role="link"]')) return;
      if (latest.current(e.key)) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
