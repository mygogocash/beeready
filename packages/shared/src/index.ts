export * from './analytics';
export * from './billing';
export * from './account';
export * from './content';
export * from './dates';
export * from './display-name';
export * from './fractions';
export * from './in-app-browser';
export * from './path';
export * from './progress';
export * from './ranking';
export * from './readiness';
export * from './scoring';
export * from './streak';
export * from './timer';
export * from './tutor';

/** Response shape of GET /api/me */
export interface MeResponse {
  user: { id: string; name: string; image: string | null; isAnonymous?: boolean } | null;
  /** Where the session came from: the signed cookie cache or a D1 read. */
  sessionSource?: 'cookie-cache' | 'database';
}

export const AUTH_BASE_PATH = '/api/auth';
export * from './kru';
export * from './site-config';
export * from './url-safety';
