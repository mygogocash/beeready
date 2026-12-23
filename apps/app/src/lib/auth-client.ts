import { AUTH_BASE_PATH } from '@beeready/shared';
import { createAuthClient } from 'better-auth/react';

import { getApiOrigin, nativeClientHeaders } from './config';

/**
 * Better Auth client. On web the Worker serves the app and /api/* from one origin, so the session
 * cookie is first-party everywhere, including inside the LINE in-app browser.
 */
export const authClient = createAuthClient({
  baseURL: getApiOrigin(),
  basePath: AUTH_BASE_PATH,
  fetchOptions: { headers: nativeClientHeaders() },
});
