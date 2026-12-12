/**
 * The contact form (/contact → POST /api/contact): the fields, their limits and one validator that
 * the app (before sending) and the Worker (before storing) both run, so they never disagree.
 *
 * Spam: `website` is a honeypot. The form hides it from people (off-screen, aria-hidden, no tab
 * stop, autocomplete off), so only a bot fills it in. The Worker answers such a post as if it had
 * worked and drops it. The Worker also rate-limits per IP.
 */

/** In the order the form lists them (the Thai labels are in the app's contact form). */
export const CONTACT_TOPICS = ['usage', 'content', 'account', 'feedback', 'other'] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number];

export const CONTACT_LIMITS = {
  name: 80,
  email: 254,
  messageMin: 10,
  messageMax: 2000,
  /** Bytes of request body the Worker reads at most. */
  body: 16_000,
} as const;

/** Messages are deleted this many days after they arrive (the Worker's daily Cron Trigger). */
export const CONTACT_RETENTION_DAYS = 180;

/** POST /api/contact */
export interface ContactRequest {
  name?: string;
  email: string;
  topic: ContactTopic;
  message: string;
  /** Honeypot: must be empty. */
  website?: string;
}

/** A message that passed validation (trimmed). */
export interface ContactMessage {
  name: string | null;
  email: string;
  topic: ContactTopic;
  message: string;
}

export type ContactField = 'name' | 'email' | 'topic' | 'message';
export type ContactProblem = 'required' | 'invalid' | 'too_short' | 'too_long';
export type ContactErrors = Partial<Record<ContactField, ContactProblem>>;

export type ContactValidation = { ok: true; value: ContactMessage } | { ok: false; errors: ContactErrors };

/** Response of a rejected POST /api/contact (400). */
export interface ContactErrorResponse {
  error: 'invalid_contact';
  fields: ContactErrors;
}

// One "@", something on both sides, a dot in the domain, no spaces. Deliberately loose: the
// address is only used to reply, and a stricter pattern rejects real addresses.
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
// C0 controls except tab and newline, DEL, and the bidi overrides (they can disguise text in logs).
const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F‪-‮⁦-⁩]/g;

function clean(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(CONTROL, '').trim() : '';
}

/** Length in characters as people count them (a Thai syllable with marks is still several). */
function length(value: string): number {
  return [...value].length;
}

/** True when the honeypot field has anything in it. */
export function isHoneypotFilled(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const website = (body as { website?: unknown }).website;
  return website !== undefined && website !== null && website !== '';
}

export function validateContact(body: unknown): ContactValidation {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const errors: ContactErrors = {};

  const name = clean(b.name);
  if (b.name !== undefined && b.name !== null && typeof b.name !== 'string') errors.name = 'invalid';
  else if (length(name) > CONTACT_LIMITS.name) errors.name = 'too_long';

  const email = clean(b.email);
  if (!email) errors.email = 'required';
  else if (email.length > CONTACT_LIMITS.email) errors.email = 'too_long';
  else if (!EMAIL.test(email)) errors.email = 'invalid';

  const topic = b.topic;
  if (topic === undefined || topic === null || topic === '') errors.topic = 'required';
  else if (!(CONTACT_TOPICS as readonly unknown[]).includes(topic)) errors.topic = 'invalid';

  const message = clean(b.message);
  if (!message) errors.message = 'required';
  else if (length(message) < CONTACT_LIMITS.messageMin) errors.message = 'too_short';
  else if (length(message) > CONTACT_LIMITS.messageMax) errors.message = 'too_long';

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { name: name || null, email, topic: topic as ContactTopic, message } };
}
