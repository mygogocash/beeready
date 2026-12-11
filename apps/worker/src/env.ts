export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Public origin of this environment, e.g. https://beeready-dev.<subdomain>.workers.dev */
  BETTER_AUTH_URL: string;
  /** wrangler secret / .dev.vars */
  BETTER_AUTH_SECRET: string;
  /** LINE Login channel ID. Must be the channel that owns the LIFF app (ID token `aud`). */
  LINE_CHANNEL_ID: string;
  /** wrangler secret / .dev.vars */
  LINE_CHANNEL_SECRET: string;
}
