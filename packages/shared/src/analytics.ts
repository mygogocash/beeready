/**
 * Analytics: the event catalog, the rule that keeps personal data and answers out of it, and the
 * PDPA consent record.
 *
 * - Cloudflare Web Analytics (cookieless page views and Core Web Vitals) runs without consent.
 * - PostHog (product events, funnels, session replay) runs only after "ยอมรับทั้งหมด".
 *
 * Every event property is declared here with a kind, and `cleanProps` drops anything else. String
 * properties are identifiers only (`ANALYTICS_ID_PATTERN`: ASCII letters, digits and `_ . : -`), so
 * free text cannot pass: no email (no `@`), no name (no spaces, no Thai), no question text, choice or
 * explanation. Numbers are counts or percentages. No property names an answer or a choice.
 */

/** What a property may hold. */
export type AnalyticsPropKind =
  /** An identifier or enum value: unit, mock, question ID, step name, reason code. */
  | 'id'
  /** A whole number from 0 to 100,000. */
  | 'count'
  /** A whole percentage from 0 to 100. */
  | 'pct'
  | 'flag';

export const ANALYTICS_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const MAX_COUNT = 100_000;

/**
 * The events BeeReady sends to PostHog, with their properties. Adding one: declare it here, call
 * `track()` (apps/app/src/lib/analytics.ts), and keep to IDs, counts, percentages and flags.
 *
 * TODO(review): `review_start` and `review_done` ({ kind: 'id', total: 'count' } / plus score:
 *   'pct') once the review feature is on main. It was not when analytics was added.
 * TODO(tutor): `tutor_open` ({ kind: 'id' }) once the AI tutor is on main. It was not when
 *   analytics was added.
 */
export const ANALYTICS_EVENTS = {
  /** An onboarding step was shown (first-time onboarding only, not ฉัน → แก้ไข). */
  onboarding_step: { step: 'id', index: 'count' },
  /** First-time onboarding finished. */
  onboarding_done: { exam: 'id', start_mode: 'id', daily_goal: 'count', has_exam_date: 'flag' },
  /** The server scored the placement quiz. */
  placement_done: { score: 'pct', correct: 'count', total: 'count' },
  /** A practice set started: a unit lesson (`unit` = unit ID) or a drill (`unit` = "drill"). */
  lesson_start: { kind: 'id', unit: 'id', total: 'count' },
  /** A practice set finished; every answer was already checked by the server. */
  lesson_done: { kind: 'id', unit: 'id', score: 'pct', correct: 'count', total: 'count', duration_sec: 'count' },
  /** A mock exam started (its timer began). */
  mock_start: { mock: 'id' },
  /** The server scored a submitted mock exam. */
  mock_submit: { mock: 'id', score: 'pct', passed: 'flag', answered: 'count', total: 'count' },
  /** "แชร์ผลสอบ" on the results screen; `outcome` is shared, copied, cancelled or failed. */
  results_share: { kind: 'id', outcome: 'id' },
  /** The อันดับ tab was opened. */
  ranking_view: {},
  /** A guest pressed "เข้าสู่ระบบด้วย Google". */
  google_link_start: {},
  /** The guest came back signed in with Google (same analytics identity, see /api/analytics/id). */
  google_link_done: {},
  /** A question report was sent. The optional note is never sent to analytics. */
  report_question: { question: 'id', reason: 'id' },
} as const satisfies Record<string, Record<string, AnalyticsPropKind>>;

export type AnalyticsEventName = keyof typeof ANALYTICS_EVENTS;

type PropValue<K extends AnalyticsPropKind> = K extends 'flag' ? boolean : K extends 'id' ? string : number;

/** The properties of one event, typed from the catalog. */
export type AnalyticsProps<E extends AnalyticsEventName> = {
  -readonly [P in keyof (typeof ANALYTICS_EVENTS)[E]]: (typeof ANALYTICS_EVENTS)[E][P] extends AnalyticsPropKind
    ? PropValue<(typeof ANALYTICS_EVENTS)[E][P]>
    : never;
};

export type CleanProps = Record<string, string | number | boolean>;

export function isAnalyticsEvent(name: string): name is AnalyticsEventName {
  return Object.prototype.hasOwnProperty.call(ANALYTICS_EVENTS, name);
}

/** Whether `value` is allowed for a property of `kind`. */
export function isSafeValue(kind: AnalyticsPropKind, value: unknown): boolean {
  switch (kind) {
    case 'id':
      return typeof value === 'string' && ANALYTICS_ID_PATTERN.test(value);
    case 'count':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_COUNT;
    case 'pct':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100;
    case 'flag':
      return typeof value === 'boolean';
  }
}

/**
 * The properties of `event` that are declared in the catalog and hold a safe value. Everything
 * else is dropped and listed in `dropped` (the app warns about it in development).
 */
export function cleanProps(event: string, props: Record<string, unknown> | undefined): { props: CleanProps; dropped: string[] } {
  const spec: Record<string, AnalyticsPropKind> | undefined = isAnalyticsEvent(event) ? ANALYTICS_EVENTS[event] : undefined;
  const out: CleanProps = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(props ?? {})) {
    const kind = spec && Object.prototype.hasOwnProperty.call(spec, key) ? spec[key] : undefined;
    if (kind && isSafeValue(kind, value)) out[key] = value as string | number | boolean;
    else dropped.push(key);
  }
  return { props: out, dropped };
}

// ---- consent -----------------------------------------------------------------------------------

/** localStorage key of the learner's choice. The pre-paint script in +html.tsx reads it too. */
export const CONSENT_KEY = 'bee.consent.v1';
/**
 * Bump when the privacy notice changes what PostHog collects: every stored choice is then asked
 * again (an older record no longer parses).
 */
export const CONSENT_VERSION = 1;

/** "all" = ยอมรับทั้งหมด (PostHog on); "essential" = เฉพาะที่จำเป็น (no PostHog at all). */
export type ConsentChoice = 'all' | 'essential';

export interface ConsentRecord {
  v: typeof CONSENT_VERSION;
  choice: ConsentChoice;
  /** When the choice was made (ms). */
  at: number;
}

export function makeConsent(choice: ConsentChoice, at: number): ConsentRecord {
  return { v: CONSENT_VERSION, choice, at };
}

/** The stored choice, or null when there is none (or it is unreadable or from an older version). */
export function parseConsent(raw: string | null | undefined): ConsentRecord | null {
  if (!raw) return null;
  try {
    const c = JSON.parse(raw) as Partial<ConsentRecord> | null;
    if (!c || c.v !== CONSENT_VERSION || (c.choice !== 'all' && c.choice !== 'essential')) return null;
    return { v: CONSENT_VERSION, choice: c.choice, at: typeof c.at === 'number' && Number.isFinite(c.at) ? c.at : 0 };
  } catch {
    return null;
  }
}

/**
 * Inline JavaScript for the page head (+html.tsx), run before first paint:
 * - marks <html> with `bee-consent-set` when a valid choice is stored, so CSS hides the consent
 *   banner that the static HTML contains (no flash for returning visitors, no layout shift for new
 *   ones);
 * - adds the Cloudflare Web Analytics beacon when this host has a site token.
 * It must match `parseConsent` (the tests run it against the same records).
 */
export function headAnalyticsScript(webAnalyticsTokens: Readonly<Record<string, string>>): string {
  const tokens: Record<string, string> = {};
  for (const [host, token] of Object.entries(webAnalyticsTokens)) {
    if (token && /^[A-Za-z0-9]{16,64}$/.test(token) && /^[a-z0-9.-]+(:\d+)?$/.test(host)) tokens[host] = token;
  }
  return (
    `(function(){var d=document.documentElement;` +
    `try{var c=JSON.parse(localStorage.getItem(${JSON.stringify(CONSENT_KEY)})||'null');` +
    `if(c&&c.v===${CONSENT_VERSION}&&(c.choice==='all'||c.choice==='essential'))d.classList.add('bee-consent-set')}catch(e){}` +
    `try{var m=${JSON.stringify(tokens)};var h=Object.prototype.hasOwnProperty;` +
    `var t=(h.call(m,location.host)&&m[location.host])||(h.call(m,location.hostname)&&m[location.hostname]);if(t){var s=document.createElement('script');` +
    `s.defer=true;s.src=${JSON.stringify(WEB_ANALYTICS_BEACON_SRC)};` +
    `s.setAttribute('data-cf-beacon',JSON.stringify({token:t,spa:true}));document.head.appendChild(s)}}catch(e){}})();`
  );
}

/** Cloudflare's cookieless Web Analytics beacon. */
export const WEB_ANALYTICS_BEACON_SRC = 'https://static.cloudflareinsights.com/beacon.min.js';

// ---- API ---------------------------------------------------------------------------------------

/** PostHog settings for this environment, from GET /api/features. null = PostHog off. */
export interface PosthogConfig {
  /** Project API key: a public client token (phc_…). */
  key: string;
  /** Ingestion host, e.g. https://us.i.posthog.com. */
  host: string;
}

/** GET /api/analytics/id: the learner's analytics identity. */
export interface AnalyticsIdResponse {
  /**
   * A pseudonymous ID: an HMAC of the account's analytics seed, never the user ID, email or name.
   * It stays the same when a guest signs in with Google.
   */
  id: string;
  /**
   * The account the ID belongs to (the session's user, as in /api/me). The app checks it against the
   * user it holds, so an ID for an account signed in from another tab is never used. It stays in the
   * browser: only `id` goes to PostHog.
   */
  userId: string;
}
