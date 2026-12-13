import type {
  CalendarMark,
  KruAnalysisResponse,
  KruAttemptResponse,
  KruAttemptState,
  KruCalendarResponse,
  KruHistoryResponse,
  KruLessonResponse,
  KruLessonsResponse,
  KruMeResponse,
  KruOpenAttemptResponse,
  KruPartId,
  KruProfile,
  KruQuizResponse,
  KruResultResponse,
  KruStartRequest,
  MarkInput,
} from '@beeready/shared';
import { AUTH_BASE_PATH } from '@beeready/shared';

import { ApiError } from './api';
import { getApiOrigin } from './config';

/**
 * Client for /api/kru/* (the ครูผู้ช่วย app) and the email sign-up/sign-in of Better Auth.
 * Errors are ApiError with the server's code: 'unauthorized' and 'account_required' mean "go to
 * log-in", 'trial_ended' means "show the plan gate".
 */
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(getApiOrigin() + path, {
    method,
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const o = (data ?? {}) as { error?: unknown; code?: unknown; fields?: unknown };
    const err = new ApiError(res.status, String(o.error ?? o.code ?? res.statusText)) as ApiError & { fields?: Record<string, string> };
    if (o.fields && typeof o.fields === 'object') err.fields = o.fields as Record<string, string>;
    throw err;
  }
  return data as T;
}

/** Field messages from a 400 (profile, calendar mark), keyed by field. */
export function fieldErrors(e: unknown): Record<string, string> {
  return (e as { fields?: Record<string, string> })?.fields ?? {};
}

export function needsSignIn(e: unknown): boolean {
  return e instanceof ApiError && (e.code === 'unauthorized' || e.code === 'account_required');
}

/**
 * A form-level message for a failed save, or null when the error is only field messages (shown
 * beside the fields). account_changed: another tab signed in as someone else meanwhile.
 */
export function formError(e: unknown): string | null {
  if (e instanceof ApiError && e.code === 'account_changed') {
    return 'บัญชีที่เข้าสู่ระบบเปลี่ยนไป (อาจมีการเข้าสู่ระบบในแท็บอื่น) ข้อมูลนี้ยังไม่ได้บันทึก โหลดหน้านี้ใหม่หรือเข้าสู่ระบบอีกครั้ง';
  }
  if (Object.keys(fieldErrors(e)).length) return null;
  return 'บันทึกไม่สำเร็จ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง';
}

export function trialEnded(e: unknown): boolean {
  return e instanceof ApiError && e.code === 'trial_ended';
}

const K = '/api/kru';

export const kruApi = {
  me: () => request<KruMeResponse>('GET', `${K}/me`),
  /** `userId`: the account the form was filled for; the server refuses a save into another one. */
  saveProfile: (userId: string, p: KruProfile) => request<{ profile: KruProfile }>('PUT', `${K}/profile`, { ...p, expectUserId: userId }),
  analysis: () => request<KruAnalysisResponse>('GET', `${K}/analysis`),
  calendar: () => request<KruCalendarResponse>('GET', `${K}/calendar`),
  addMark: (m: MarkInput) => request<{ mark: CalendarMark }>('POST', `${K}/calendar`, m),
  updateMark: (id: string, m: MarkInput) => request<{ mark: CalendarMark }>('PUT', `${K}/calendar/${encodeURIComponent(id)}`, m),
  deleteMark: (id: string) => request<null>('DELETE', `${K}/calendar/${encodeURIComponent(id)}`),
  lessons: () => request<KruLessonsResponse>('GET', `${K}/lessons`),
  lesson: (id: string) => request<KruLessonResponse>('GET', `${K}/lessons/${encodeURIComponent(id)}`),
  reading: (id: string, seen: string[], expectUserId: string) =>
    request<{ seen: string[] }>('PUT', `${K}/lessons/${encodeURIComponent(id)}/reading`, { seen, expectUserId }),
  quiz: (id: string, answers: { questionId: string; choice: number | null }[]) =>
    request<KruQuizResponse>('POST', `${K}/lessons/${encodeURIComponent(id)}/quiz`, { answers }),
  startSet: (id: string, body: KruStartRequest) => request<KruOpenAttemptResponse>('POST', `${K}/sets/${encodeURIComponent(id)}/start`, body),
  attempt: (id: string) => request<KruAttemptResponse>('GET', `${K}/attempts/${encodeURIComponent(id)}`),
  saveState: (id: string, state: KruAttemptState) => request<null>('PUT', `${K}/attempts/${encodeURIComponent(id)}/state`, { state }),
  submit: (id: string, answers: { questionId: string; choice: number | null }[]) =>
    request<KruResultResponse>('POST', `${K}/attempts/${encodeURIComponent(id)}/submit`, { answers }),
  history: (part: KruPartId) => request<KruHistoryResponse>('GET', `${K}/history?part=${part}`),

  signUpEmail: (b: { name: string; email: string; password: string }) =>
    request<{ user: { id: string } }>('POST', `${AUTH_BASE_PATH}/sign-up/email`, b),
  signInEmail: (b: { email: string; password: string }) => request<{ user: { id: string } }>('POST', `${AUTH_BASE_PATH}/sign-in/email`, b),
  signInSocialUrl: (provider: 'google' | 'line', callbackURL: string) =>
    request<{ url: string; redirect: boolean }>('POST', `${AUTH_BASE_PATH}/sign-in/social`, {
      provider,
      callbackURL,
      errorCallbackURL: `/kru/login?signin=error`,
    }),
  signOut: () => request<{ success: boolean }>('POST', `${AUTH_BASE_PATH}/sign-out`, {}),
};
