import {
  type AnalyticsEventName,
  type AnalyticsProps,
  type CleanProps,
  type ConsentChoice,
  type PosthogConfig,
  type SignInProvider,
  cleanProps,
  isAnalyticsEvent,
} from '@beeready/shared';
import type { PostHog, PostHogConfig } from 'posthog-js';
import { Platform } from 'react-native';

import { api } from './api';
import { refreshConsent } from './consent';

/**
 * Product analytics (PostHog), only with the learner's consent.
 *
 * - Before a choice, and after "เฉพาะที่จำเป็น": posthog-js is not even downloaded (it is a lazy
 *   chunk), and `track()` keeps nothing.
 * - After "ยอมรับทั้งหมด": posthog-js loads, identified from the start with the server-derived
 *   analytics ID (GET /api/analytics/id, an HMAC: never the user ID, email or name), and the events
 *   tracked since are sent. Session replay masks every input and all text.
 * - Withdrawing consent (ฉัน → ความเป็นส่วนตัว, in this tab or another) opts PostHog out, which also
 *   stops replay, and removes its identity from this device's storage; after a reload it does not
 *   load at all.
 * - PostHog captures only while the identity matches the signed-in account: it is paused on sign-out
 *   and reset, and while the next ID is fetched. Events tracked meanwhile wait (up to MAX_QUEUE) and
 *   are dropped at an account boundary, so nothing is sent under another learner's ID.
 *
 * Events and their properties are declared in packages/shared (ANALYTICS_EVENTS); `cleanProps`
 * drops anything undeclared or unsafe, and `before_send` checks again.
 */

export interface AnalyticsContext {
  /** Only triggers a check: the runtime always re-reads the stored choice (refreshConsent). */
  consent: ConsentChoice | null | undefined;
  /** undefined while /api/features has not answered; null when this environment has no PostHog. */
  posthog: PosthogConfig | null | undefined;
  user: { id: string; isAnonymous: boolean; provider?: SignInProvider | null } | null;
}

interface Queued {
  event: AnalyticsEventName;
  props: CleanProps;
  now: boolean;
  /** The account it happened in (the user seen when it was tracked, or the next one seen). */
  owner: string | null;
}

/** Events tracked (with consent) before PostHog is ready: at most this many wait. */
const MAX_QUEUE = 50;
/** After a failed start (offline, API down): try again after these delays, then on focus/online. */
const RETRY_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

let ctx: AnalyticsContext = { consent: undefined, posthog: undefined, user: null };
let client: PostHog | null = null;
let clientKey: string | null = null;
/** The ingestion origin the client was initialized with (posthog-js sets it only at init). */
let clientHost: string | null = null;
/** PostHog is capturing: consent, the project and the identity all match. */
let active = false;
let identity: { userId: string; id: string } | null = null;
/** Analytics IDs fetched in this tab, by user: a guest who linked Google keeps the same one. */
const knownIds = new Map<string, string>();
let account: string | null = null;
let queue: Queued[] = [];
/** Bumped at every account boundary (sign-out, reset): work started before it is dropped. */
let epoch = 0;
let running: Promise<void> | null = null;
let again = false;
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let watching = false;

function allowed(): boolean {
  return refreshConsent()?.choice === 'all';
}

/**
 * Tracks a product event. Without consent it does nothing at all; with consent it is sent once
 * PostHog is ready. `now` sends it at once (before a redirect, e.g. to Google). `owner` names the
 * account it belongs to when the caller knows better than the last user seen (a session change).
 */
export function track<E extends AnalyticsEventName>(
  event: E,
  props: AnalyticsProps<E>,
  opts: { now?: boolean; owner?: string } = {},
): void {
  if (Platform.OS !== 'web') return;
  // The stored choice, not the context: a screen's first effect runs before the root layout's.
  if (!allowed() || ctx.posthog === null) return;
  const clean = cleanProps(event, props as Record<string, unknown>);
  if (clean.dropped.length && typeof __DEV__ !== 'undefined' && __DEV__) {
    console.warn(`[bee] analytics: dropped ${clean.dropped.join(', ')} from ${event}`);
  }
  // Restore the guest's analytics ID from LINK_KEY if another tab adopted the Google link before
  // this tab reloaded (read-only lookup; does not touch `done` or fire google_link_done again).
  if (opts.owner && opts.owner !== identity?.userId && !knownIds.has(opts.owner)) {
    readGoogleLinkId(opts.owner);
  }
  // At once only under its own account's identity. An event that names another account (the Google
  // account a guest just signed in to) waits until that account's ID is installed, and owner-less
  // events wait while this tab's session may be stale (reconciling or revalidating).
  const freshSession = !running && !revalidating && identity !== null && ctx.user?.id === identity.userId;
  const mine = opts.owner
    ? opts.owner === identity?.userId || (identity !== null && knownIds.get(opts.owner) === identity.id)
    : freshSession;
  if (client && active && mine) {
    capture({ event, props: clean.props, now: !!opts.now });
  } else if (queue.length < MAX_QUEUE) {
    queue.push({ event, props: clean.props, now: !!opts.now, owner: opts.owner ?? ctx.user?.id ?? null });
  }
}

/** Called by useAnalytics (root layout) whenever the consent, the features or the user change. */
export function updateAnalytics(next: AnalyticsContext): void {
  ctx = next;
  if (Platform.OS !== 'web') return;
  // Discard queued events immediately on withdrawal, even while an earlier reconciliation is in flight.
  if (!allowed()) queue = [];
  // Events tracked before any account was known (onboarding on a first visit) belong to the first
  // one seen.
  if (next.user) for (const q of queue) q.owner ??= next.user.id;
  watchConnectivity();
  if (running) {
    again = true;
    return;
  }
  running = reconcile()
    .then(
      () => {
        failures = 0;
      },
      (e) => {
        console.warn('[bee] analytics', e);
        scheduleRetry();
      },
    )
    .finally(() => {
      running = null;
      if (again) {
        again = false;
        updateAnalytics(ctx);
      }
    });
}

function scheduleRetry() {
  if (retryTimer || failures >= RETRY_MS.length) return;
  retryTimer = setTimeout(() => {
    retryTimer = null;
    updateAnalytics(ctx);
  }, RETRY_MS[failures++]);
}

/** Written at every account boundary, so the other open tabs drop their cached ID too. */
const FORGET_KEY = 'bee.analytics.forget';
/** BroadcastChannel fallback so other tabs hear account boundaries even if localStorage throws. */
const FORGET_CHANNEL = 'bee.analytics.boundary';
let boundaryChannel: BroadcastChannel | null = null;

function ensureBoundaryChannel(): BroadcastChannel | null {
  if (boundaryChannel || typeof BroadcastChannel === 'undefined') return boundaryChannel;
  try {
    boundaryChannel = new BroadcastChannel(FORGET_CHANNEL);
    boundaryChannel.onmessage = () => {
      dropIdentity();
      updateAnalytics(ctx);
    };
  } catch {
    boundaryChannel = null;
  }
  return boundaryChannel;
}

/**
 * After the bounded retries: try again when the tab comes back or the network returns. And an
 * account boundary in another tab (sign-out, or a reset that changes a linked account's ID) applies
 * here as well.
 */
function watchConnectivity() {
  if (watching || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  watching = true;
  const retry = () => {
    if (failures > 0 && !retryTimer) updateAnalytics(ctx);
    else void revalidate();
  };
  window.addEventListener('online', retry);
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') retry();
    });
  }
  window.addEventListener('storage', (e) => {
    if (e.key !== FORGET_KEY) return;
    dropIdentity();
    updateAnalytics(ctx);
  });
  ensureBoundaryChannel();
}

/**
 * An account boundary ("ล้างความคืบหน้า", signing out): PostHog pauses until the next account's ID
 * is installed, and events not sent yet are dropped. A late ID response for the old account is
 * ignored. Other tabs do the same (FORGET_KEY + BroadcastChannel fallback), regardless of consent
 * because withdrawn tabs still retain their cached `identity`.
 */
export function forgetAnalyticsIdentity(): void {
  dropIdentity();
  if (Platform.OS !== 'web') return;
  try {
    window.localStorage.setItem(FORGET_KEY, String(Date.now()));
  } catch {
    // blocked storage: BroadcastChannel below notifies live tabs, and revalidation covers reloads
  }
  try {
    ensureBoundaryChannel()?.postMessage('forget');
  } catch {
    // BroadcastChannel unavailable or closed
  }
}

/**
 * A Google sign-in this device started from a guest session: the guest's user ID, and its analytics
 * ID when this tab had it (with consent). Read once, by the first tab that sees the session become
 * the Google account: normally the tab that comes back from Google.
 */
const LINK_KEY = 'bee.analytics.google-link';
/** A sign-in not completed within this time is forgotten. */
const LINK_TTL_MS = 30 * 60_000;

/** Before the redirect to Google: which guest is signing in. */
export function beginGoogleLink(guestId: string): void {
  if (Platform.OS !== 'web') return;
  const id = allowed() ? (knownIds.get(guestId) ?? null) : null;
  try {
    window.localStorage.setItem(LINK_KEY, JSON.stringify({ guest: guestId, id, at: Date.now(), done: false }));
  } catch {
    // blocked storage: the sign-in still works, without its google_link_done
  }
}

/**
 * The session became a Google account after `guestId`: true once per sign-in this device started
 * from that guest (marks `done: true` so another tab that adopts the session gets false, while
 * keeping the guest's analytics ID readable for tabs that adopt afterwards). The guest's analytics ID
 * from before the redirect is known again, so the guest's own events (a mock exam finished after
 * signing in) still count when the server kept that ID for the Google account, and are still dropped
 * when the account has another one.
 */
function readGoogleLinkId(guestId: string): string | null {
  if (Platform.OS !== 'web') return null;
  try {
    const raw = window.localStorage.getItem(LINK_KEY);
    const link = raw ? (JSON.parse(raw) as { guest?: unknown; id?: unknown; at?: unknown }) : null;
    if (!link || link.guest !== guestId) return null;
    if (typeof link.at !== 'number' || Date.now() - link.at > LINK_TTL_MS) return null;
    if (typeof link.id === 'string' && link.id) {
      knownIds.set(guestId, link.id);
      return link.id;
    }
    return null;
  } catch {
    return null;
  }
}

export function completeGoogleLink(guestId: string): boolean {
  if (Platform.OS !== 'web') return false;
  let link: { guest?: unknown; id?: unknown; at?: unknown; done?: unknown } | null;
  try {
    const raw = window.localStorage.getItem(LINK_KEY);
    link = raw ? (JSON.parse(raw) as typeof link) : null;
    if (!link || link.guest !== guestId) return false;
    if (typeof link.at !== 'number' || Date.now() - link.at > LINK_TTL_MS) {
      window.localStorage.removeItem(LINK_KEY);
      return false;
    }
    if (typeof link.id === 'string' && link.id && !knownIds.has(guestId)) knownIds.set(guestId, link.id);
    if (link.done) return false;
    window.localStorage.setItem(LINK_KEY, JSON.stringify({ ...link, done: true }));
    return true;
  } catch {
    return false;
  }
}

/** At most one check of a running identity per this many ms (focus, online). */
const REVALIDATE_MS = 60_000;
let revalidatedAt = 0;
let revalidating = false;

/**
 * A running identity is checked again when the tab comes back or the network returns: a reset on
 * another device can change a linked account's ID for the same user. Capture goes on meanwhile; a
 * changed ID is installed like any other account boundary.
 */
async function revalidate(): Promise<void> {
  if (!identity || !client || !active || running || revalidating || !allowed()) return;
  const now = Date.now();
  if (now - revalidatedAt < REVALIDATE_MS) return;
  revalidating = true;
  const { userId, id } = identity;
  const started = epoch;
  try {
    const res = await api.analyticsId();
    if (epoch !== started || identity?.userId !== userId || res.userId !== userId) return;
    revalidatedAt = Date.now();
    if (res.id !== id) {
      dropIdentity();
      updateAnalytics(ctx);
    }
  } catch {
    // offline again: the next focus or reconnect checks (cooldown advances only on success)
  } finally {
    revalidating = false;
  }
}

/** Checks again with the current context (after an account boundary that changed no user). */
export function refreshAnalytics(): void {
  updateAnalytics(ctx);
}

function dropIdentity() {
  epoch += 1;
  identity = null;
  knownIds.clear();
  account = null;
  queue = [];
  if (client) pause(client);
}

async function reconcile(): Promise<void> {
  const started = epoch;
  const { posthog: cfg, user } = ctx;
  if (!allowed()) {
    queue = [];
    account = null;
    if (client) withdraw(client);
    else removePosthogStorage(clientKey ?? cfg?.key ?? null);
    return;
  }
  if (cfg === null || (client && cfg && (cfg.key !== clientKey || cfg.host !== clientHost))) {
    // PostHog turned off for this environment, or moved to another project or ingestion host: stop the
    // running client (the new settings take effect on the next page load).
    queue = [];
    if (client) pause(client);
    return;
  }
  if (!cfg || !user) {
    // Features or session not there yet (or signed out): keep the queue, capture nothing.
    if (client) pause(client);
    return;
  }
  const stale = () =>
    !allowed() || epoch !== started || ctx.user?.id !== user.id || ctx.posthog?.key !== cfg.key || ctx.posthog?.host !== cfg.host;
  if (identity?.userId !== user.id) {
    if (client) pause(client); // nothing under the previous identity meanwhile
    const res = await api.analyticsId();
    if (stale()) {
      again = true;
      return;
    }
    // The session cookie belongs to another account (signed in or out in another tab): this tab's
    // user is out of date. Try again once the store has caught up.
    if (res.userId !== user.id) throw new Error('analytics ID for another account');
    identity = { userId: user.id, id: res.id };
    knownIds.set(user.id, res.id);
    revalidatedAt = Date.now();
  }
  const id = identity.id;
  if (!client) {
    // A separate chunk: never downloaded without consent.
    const { default: posthog } = await import('posthog-js');
    // Withdrawn (here or in another tab), signed out or reset while it downloaded: start over.
    if (stale()) {
      again = true;
      return;
    }
    posthog.init(cfg.key, posthogOptions(cfg, id));
    client = posthog;
    clientKey = cfg.key;
    clientHost = cfg.host;
  }
  if (client.get_distinct_id() !== id) {
    // Another person on this device (sign-out, a different Google account): their identity straight
    // away, never a random anonymous one in between.
    client.reset({ bootstrap: { distinctID: id, isIdentifiedID: true } });
    account = null;
  }
  // Paused, withdrawn earlier in this tab, or opted out by a withdrawal in an earlier visit. Opting in
  // also restarts replay if the project records sessions.
  if (client.has_opted_out_capturing()) client.opt_in_capturing({ captureEventName: false });
  active = true;
  const kind = user.isAnonymous ? 'guest' : user.provider === undefined ? 'google' : (user.provider ?? 'account');
  if (account !== kind) {
    client.setPersonProperties({ account: kind });
    account = kind;
  }
  // Only this account's events. A session change this tab only observed (a sign-out elsewhere whose
  // marker it missed) leaves the previous learner's events here: those are dropped, unless they map
  // to the same ID (a guest who just linked Google).
  const pending = queue.filter((q) => {
    if (q.owner === null || q.owner === user.id) return true;
    const known = knownIds.get(q.owner) ?? readGoogleLinkId(q.owner);
    return known === id;
  });
  queue = [];
  for (const q of pending) capture(q);
}

function capture(q: Pick<Queued, 'event' | 'props' | 'now'>) {
  client?.capture(q.event, q.props, q.now ? { send_instantly: true } : undefined);
}

/** posthog-js options: identified from the start, nothing captured automatically but page views. */
export function posthogOptions(cfg: PosthogConfig, distinctId: string): Partial<PostHogConfig> {
  return {
    api_host: cfg.host,
    defaults: '2026-05-30',
    bootstrap: { distinctID: distinctId, isIdentifiedID: true },
    person_profiles: 'identified_only',
    // No cookies: PostHog keeps its state in localStorage, removed when consent is withdrawn.
    persistence: 'localStorage',
    capture_pageview: 'history_change',
    capture_pageleave: 'if_capture_pageview',
    // Autocapture would record the text of what was tapped: a question's choices. Off, with the
    // other automatic captures; Cloudflare Web Analytics already measures Core Web Vitals.
    autocapture: false,
    rageclick: false,
    capture_dead_clicks: false,
    capture_heatmaps: false,
    capture_exceptions: false,
    capture_performance: { network_timing: false, web_vitals: false },
    mask_all_text: true,
    mask_all_element_attributes: true,
    mask_personal_data_properties: true,
    disable_surveys: true,
    disable_product_tours: true,
    disable_conversations: true,
    disable_web_experiments: true,
    enable_recording_console_log: false,
    session_recording: {
      // Every input, and all text: questions, choices, explanations and the learner's name never
      // reach a replay. Replays show layout, taps and navigation.
      maskAllInputs: true,
      maskTextSelector: '*',
      recordHeaders: false,
      recordBody: false,
      // No network requests in replays (they would show API responses).
      maskCapturedNetworkRequestFn: () => null,
    },
    before_send: guardEvent,
  };
}

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const URL_KEYS = new Set([
  '$current_url',
  '$referrer',
  '$initial_referrer',
  '$pathname',
  '$initial_current_url',
  '$initial_pathname',
  '$prev_pageview_pathname',
  '$external_referrer',
]);
const URL_VALUE_RE = /^https?:\/\//i;

function isUrlPropKey(key: string): boolean {
  return URL_KEYS.has(key) || (key.startsWith('$') && (key.endsWith('_url') || key.endsWith('_referrer') || key.endsWith('_pathname')));
}

function scrubAnalyticsUrl(key: string, value: string): string {
  const isUrlKey = isUrlPropKey(key);
  if (!isUrlKey && !(key.startsWith('$') && URL_VALUE_RE.test(value))) return value;
  if (value === '$direct') return value;
  try {
    if (URL_VALUE_RE.test(value)) {
      const parsed = new URL(value);
      return `${parsed.origin}${parsed.pathname}`;
    }
    if (isUrlKey) return value.split(/[?#]/, 1)[0] ?? '';
  } catch {
    return value.split(/[?#]/, 1)[0] ?? '';
  }
  return value;
}

function scrubPropValue(key: string, value: string): string {
  const scrubbed = scrubAnalyticsUrl(key, value);
  return EMAIL.test(scrubbed) ? '[redacted]' : scrubbed;
}

/**
 * Last check before anything leaves the browser: our events carry only their declared properties
 * (plus PostHog's own `$` properties), URL-valued `$` properties drop query strings and fragments,
 * and no string property anywhere looks like an email.
 */
export function guardEvent<T extends { event: string; properties: Record<string, unknown> } | null>(e: T): T {
  if (!e) return e;
  const props = e.properties;
  if (isAnalyticsEvent(e.event)) {
    const own: Record<string, unknown> = {};
    for (const k of Object.keys(props)) {
      if (!k.startsWith('$') && k !== 'token' && k !== 'distinct_id') {
        own[k] = props[k];
        delete props[k];
      }
    }
    Object.assign(props, cleanProps(e.event, own).props);
  }
  for (const [k, v] of Object.entries(props)) {
    if (typeof v === 'string') {
      props[k] = scrubPropValue(k, v);
    } else if ((k === '$set' || k === '$set_once') && v && typeof v === 'object' && !Array.isArray(v)) {
      const nested = v as Record<string, unknown>;
      for (const [nk, nv] of Object.entries(nested)) {
        if (typeof nv === 'string') nested[nk] = scrubPropValue(nk, nv);
      }
    }
  }
  return e;
}

/** Stops capturing (and replay) without touching consent: an opt-out until the next opt-in. */
function pause(ph: PostHog) {
  active = false;
  if (!ph.has_opted_out_capturing()) ph.opt_out_capturing();
}

/** Consent withdrawn: stop, and remove PostHog's identity from this device. */
function withdraw(ph: PostHog) {
  pause(ph);
  queue = [];
  account = null;
  // No reset(): it would fetch flags for a new anonymous ID, and it clears the opt-out state.
  removePosthogStorage(clientKey);
}

/**
 * PostHog's identity and session state on this device (`ph_<key>_…`). The opt-out flag
 * (`__ph_opt_in_out_<key>`) stays, so this tab's PostHog captures nothing more.
 */
function removePosthogStorage(key: string | null) {
  for (const store of [safe(() => window.localStorage), safe(() => window.sessionStorage)]) {
    if (!store) continue;
    try {
      const names: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const name = store.key(i);
        if (name && name.startsWith('ph_') && (!key || name.includes(key))) names.push(name);
      }
      for (const name of names) store.removeItem(name);
    } catch {
      // blocked storage
    }
  }
}

function safe<T>(get: () => T): T | null {
  try {
    return get();
  } catch {
    return null;
  }
}
