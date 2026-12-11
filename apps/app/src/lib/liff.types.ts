export type LiffStatus =
  /** No LIFF ID is configured for this host (e.g. local dev without .env). */
  | { state: 'disabled' }
  /** liff.init() is running. If `redirecting`, the URL carried liff.state and LIFF will location.replace() us. */
  | { state: 'pending'; redirecting: boolean }
  | { state: 'ready'; inClient: boolean; loggedIn: boolean; os: string | undefined }
  | { state: 'error'; message: string };

export interface LiffTokens {
  idToken: string;
  accessToken: string;
  /** LIFF-issued ID tokens may carry a nonce; Better Auth rejects them unless it is echoed back. */
  nonce?: string;
}
