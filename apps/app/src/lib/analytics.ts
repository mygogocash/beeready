import {
  type AnalyticsEventName,
  type AnalyticsProps,
  type CleanProps,
  type ConsentChoice,
  type PosthogConfig,
  cleanProps,
  isAnalyticsEvent,
} from '@beeready/shared';
import type { PostHog, PostHogConfig } from 'posthog-js';
import { Platform } from 'react-native';

import { api } from './api';

/**
 * Product analytics (PostHog), only with the learner's consent.
 *
 * - Before a choice, and after "เฉพาะที่จำเป็น": posthog-js is not even downloaded (it is a lazy
 *   chunk), and `track()` keeps nothing.
 * - After "ยอมรับทั้งหมด": posthog-js loads, identified from the start with the server-derived
 *   analytics ID (GET /api/analytics/id, an HMAC: never the user ID, email or name), and the events
 *   tracked since are sent. Session replay masks every input and all text.
 * - Withdrawing consent (ฉัน → ความเป็นส่วนตัว) stops recording, opts PostHog out (nothing more is
 *   sent from this tab) and removes its identity from this device's storage; after a reload it does
 *   not load at all.
 *
 * Events and their properties are declared in packages/shared (ANALYTICS_EVENTS); `cleanProps`
 * drops anything undeclared or unsafe, and `before_send` checks again.
 */

export interface AnalyticsContext {
  consent: ConsentChoice | null | undefined;
  /** undefined while /api/features has not answered; null when this environment has no PostHog. */
  posthog: PosthogConfig | null | undefined;
  user: { id: string; isAnonymous: boolean } | null;
}

interface Queued {
  event: AnalyticsEventName;
  props: CleanProps;
  now: boolean;
}

/** Events tracked (with consent) before PostHog is ready: at most this many wait. */
const MAX_QUEUE = 50;

let ctx: AnalyticsContext = { consent: undefined, posthog: undefined, user: null };
let client: PostHog | null = null;
let clientKey: string | null = null;
/** Capturing for the current consent (false after a withdrawal, until consent is given again). */
let active = false;
let identity: { userId: string; id: string } | null = null;
let account: string | null = null;
let queue: Queued[] = [];
let running: Promise<void> | null = null;
let again = false;

/**
 * Tracks a product event. Without consent it does nothing at all; with consent it is sent once
 * PostHog is ready. `now` sends it at once (before a redirect, e.g. to Google).
 */
export function track<E extends AnalyticsEventName>(event: E, props: AnalyticsProps<E>, opts: { now?: boolean } = {}): void {
  if (ctx.consent !== 'all' || ctx.posthog === null) return;
  const clean = cleanProps(event, props as Record<string, unknown>);
  if (clean.dropped.length && typeof __DEV__ !== 'undefined' && __DEV__) {
    console.warn(`[bee] analytics: dropped ${clean.dropped.join(', ')} from ${event}`);
  }
  if (client && active) {
    capture({ event, props: clean.props, now: !!opts.now });
  } else if (queue.length < MAX_QUEUE) {
    queue.push({ event, props: clean.props, now: !!opts.now });
  }
}

/** Called by useAnalytics (root layout) whenever the consent, the features or the user change. */
export function updateAnalytics(next: AnalyticsContext): void {
  ctx = next;
  if (Platform.OS !== 'web') return;
  if (running) {
    again = true;
    return;
  }
  running = reconcile()
    .catch((e) => {
      // Offline or the API is down: try again on the next change (the store syncs on focus/online).
      console.warn('[bee] analytics', e);
    })
    .finally(() => {
      running = null;
      if (again) {
        again = false;
        updateAnalytics(ctx);
      }
    });
}

/** After "ล้างความคืบหน้า" or signing out: the next analytics ID is asked for again. */
export function forgetAnalyticsIdentity(): void {
  identity = null;
  account = null;
  if (client && active) client.reset();
}

async function reconcile(): Promise<void> {
  const { consent, posthog: cfg, user } = ctx;
  if (consent !== 'all') {
    queue = [];
    if (client && active) withdraw(client);
    return;
  }
  if (cfg === null) {
    queue = [];
    return;
  }
  if (!cfg || !user) return; // features or session not there yet: keep the queue
  if (identity?.userId !== user.id) {
    const { id } = await api.analyticsId();
    identity = { userId: user.id, id };
  }
  const id = identity.id;
  // The context may have changed while waiting: start over with the latest.
  if (ctx.consent !== 'all' || ctx.user?.id !== user.id) {
    again = true;
    return;
  }
  if (!client) {
    client = await load(cfg, id);
    clientKey = cfg.key;
    if (ctx.consent !== 'all') {
      again = true;
      active = true; // so that the next run withdraws what init started
      return;
    }
  } else if (!active) {
    // Consent given again after a withdrawal in this tab.
    client.opt_in_capturing({ captureEventName: false });
  }
  active = true;
  if (client.get_distinct_id() !== id) {
    // Another person on this device (sign-out, a different Google account): a fresh identity.
    client.reset();
    client.identify(id);
    account = null;
  }
  const kind = user.isAnonymous ? 'guest' : 'google';
  if (account !== kind) {
    client.setPersonProperties({ account: kind });
    account = kind;
  }
  const pending = queue;
  queue = [];
  for (const q of pending) capture(q);
}

function capture(q: Queued) {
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

/**
 * Last check before anything leaves the browser: our events carry only their declared properties
 * (plus PostHog's own `$` properties), and no string property anywhere looks like an email.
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
    if (typeof v === 'string' && EMAIL.test(v)) props[k] = '[redacted]';
  }
  return e;
}

async function load(cfg: PosthogConfig, distinctId: string): Promise<PostHog> {
  // A separate chunk: never downloaded without consent.
  const { default: posthog } = await import('posthog-js');
  posthog.init(cfg.key, posthogOptions(cfg, distinctId));
  // A withdrawal in an earlier visit left PostHog opted out on this device.
  if (posthog.has_opted_out_capturing()) posthog.opt_in_capturing({ captureEventName: false });
  return posthog;
}

function withdraw(ph: PostHog) {
  active = false;
  queue = [];
  account = null;
  ph.stopSessionRecording();
  // No reset(): it would fetch flags for a new anonymous ID, and it clears the opt-out state.
  ph.opt_out_capturing();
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
