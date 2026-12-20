import type { KruSaveRequest, KruSavedKind, KruSavedResponse } from '@beeready/shared';
import { useEffect, useSyncExternalStore } from 'react';

import { kruApi } from '@/lib/kru-api';
import { toastError } from '@/lib/kru-toast';

/**
 * บันทึกไว้ (L, 2026-12-20): which lessons and questions the learner saved, shared by every save
 * button on screen and the saved page. Loaded once per session; a toggle shows at once and is put
 * back if the server refuses it.
 */
let keys = new Set<string>();
let loaded: Promise<void> | null = null;
const listeners = new Set<() => void>();
const key = (kind: KruSavedKind, id: string) => `${kind}:${id}`;
const emit = () => {
  for (const l of listeners) l();
};

/** Takes the server's list (the saved page calls this after its own load). */
export function setSavedFrom(r: KruSavedResponse) {
  keys = new Set([...r.lessons.map((l) => key('lesson', l.lessonId)), ...r.questions.map((q) => key('question', q.questionId))]);
  emit();
}

function load() {
  loaded ??= kruApi.saved().then(setSavedFrom, () => {
    loaded = null;
  });
  return loaded;
}

/** Forgets the list (sign-out or another account). */
export function resetSaved() {
  keys = new Set();
  loaded = null;
  emit();
}

export function useIsSaved(kind: KruSavedKind, id: string): boolean {
  useEffect(() => {
    void load();
  }, []);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => keys.has(key(kind, id)),
    () => false,
  );
}

export async function toggleSaved(req: Omit<KruSaveRequest, 'saved'>, saved: boolean) {
  const k = key(req.kind, req.id);
  const next = new Set(keys);
  if (saved) next.add(k);
  else next.delete(k);
  keys = next;
  emit();
  try {
    await kruApi.setSaved({ ...req, saved });
  } catch (e) {
    const back = new Set(keys);
    if (saved) back.delete(k);
    else back.add(k);
    keys = back;
    emit();
    toastError(e, saved ? 'บันทึกไม่สำเร็จ ลองอีกครั้ง' : 'เอาออกไม่สำเร็จ ลองอีกครั้ง');
  }
}
