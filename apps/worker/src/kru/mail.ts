import { DEFAULT_PROMO, NOTICE_ART, type NoticeDraft, SITE_CONFIG, isSafeHttpsUrl } from '@beeready/shared';
import type { Env } from '../env';

const DEFAULT_FROM = SITE_CONFIG.defaultMailFrom;
const MAIL_BEE_RE = /^[a-z0-9-]+$/;

const RESEND_TIMEOUT_MS = 10_000;

/** Escapes text for the HTML part. */
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function safeMailUrl(raw: string, base: string): string {
  if (!raw || /[\s\u0000-\u001f\u007f]/.test(raw)) throw new Error('invalid_mail_url');
  if (isSafeHttpsUrl(raw)) return raw;
  if (base) {
    try {
      const parsed = new URL(raw);
      if (parsed.origin === base && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
        return parsed.toString();
      }
    } catch {
      // fall through
    }
  }
  throw new Error('invalid_mail_url');
}

async function sendResend(env: Env, to: string, subject: string, text: string, html: string): Promise<void> {
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY missing');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM || DEFAULT_FROM, to: [to], subject, text: `${text}\n\n${SITE_CONFIG.byline}`, html }),
    signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
  });
  await res.body?.cancel().catch(() => {});
  // Counts only in logs: no address.
  if (!res.ok) throw new Error(`resend ${res.status}`);
}

/**
 * The approved mail card (L, 2026-12-19): white card, cocoa outline, round 32, colour logo on top
 * over a dashed line, a bee, a headline, one line, the cocoa button and a small note. Tables and
 * inline styles only, so mail apps keep the look; pictures are PNGs served by the app.
 */
function mailHtml(env: Env, o: { bee: string; title: string; line: string; button: string; url: string; note: string }): string {
  let base = '';
  try {
    base = new URL(env.BETTER_AUTH_URL).origin;
  } catch {
    base = '';
  }
  const bee = MAIL_BEE_RE.test(o.bee) ? o.bee : 'bee-contact-envelope';
  const url = safeMailUrl(o.url, base);
  const c = '#4A2C1C';
  // Same fonts as the app (L, 2026-12-20): Sarabun body, Space Grotesk headings (Thai falls back to Sarabun).
  // Mail apps that block web fonts show the system Thai font instead.
  const font = "Sarabun,'Noto Sans Thai',Tahoma,Arial,sans-serif";
  const head = "'Space Grotesk',Sarabun,'Noto Sans Thai',Tahoma,Arial,sans-serif";
  return (
    `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<link href="https://fonts.googleapis.com/css2?family=Sarabun:wght@400;500;700&family=Space+Grotesk:wght@500;700&display=swap" rel="stylesheet">` +
    `<style>body,td,p,a{font-family:${font}}h1{font-family:${head}}</style></head>` +
    `<body style="margin:0;padding:24px 12px;background:#F4EFE6;font-family:${font};color:${c}">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;background:#ffffff;border:1.5px solid ${c};border-radius:28px;box-shadow:0 5px 0 ${c};border-collapse:separate;overflow:hidden">` +
    `<tr><td align="center" style="padding:24px;border-bottom:1.5px dashed #EADBBE"><img src="${base}/mail/logo.png" alt="${esc(SITE_CONFIG.name)}" height="38" style="display:block;height:38px;width:auto;border:0"></td></tr>` +
    `<tr><td align="center" style="padding:36px 28px">` +
    `<img src="${base}/mail/${bee}.png" alt="" width="130" height="130" style="display:block;width:130px;height:130px;border:0">` +
    `<h1 style="margin:12px 0 0;font-family:${head};font-size:24px;line-height:1.35;font-weight:700;color:${c}">${esc(o.title)}</h1>` +
    `<p style="margin:8px 0 0;font-family:${font};font-size:16px;line-height:1.6">${esc(o.line)}</p>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px auto 0"><tr><td align="center" style="background:${c};border-radius:999px">` +
    `<a href="${esc(url)}" style="display:inline-block;min-width:220px;padding:13px 28px;font-family:${font};font-size:16px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;border:1.5px solid ${c};border-radius:999px">${esc(o.button)}</a>` +
    `</td></tr></table>` +
    `<p style="margin:22px 0 0;font-size:13px;line-height:1.6;color:#8A7767">${esc(o.note)}</p>` +
    `</td></tr>` +
    `<tr><td align="center" style="padding:18px 24px;border-top:1px solid #EADBBE;font-size:12px;line-height:1.6;color:#8A7767">${esc(SITE_CONFIG.byline)}<br>${esc(SITE_CONFIG.supportEmail)} · LINE ${esc(SITE_CONFIG.lineOaHandle)}<br>คุณได้รับอีเมลนี้เพราะมีการใช้อีเมลนี้ที่ ${esc(SITE_CONFIG.name)}</td></tr>` +
    `</table></td></tr></table></body></html>`
  );
}

/** The "confirm your email" mail (Thai), sent through Resend. Throws if Resend refuses it. */
export async function verificationMail(env: Env, user: { email: string; name: string }, url: string, trialDays = DEFAULT_PROMO.trialDays): Promise<void> {
  const line = `กดปุ่มด้านล่างเพื่อเริ่มใช้ ${SITE_CONFIG.name} ฟรี ${trialDays} วัน`;
  const note = 'ลิงก์ใช้ได้ 24 ชั่วโมง ถ้าคุณไม่ได้สมัคร ไม่ต้องทำอะไร';
  const text = ['อีกขั้นเดียว ก็เริ่มได้เลย!', '', line, url, '', note].join('\n');
  const html = mailHtml(env, { bee: 'bee-contact-envelope', title: 'อีกขั้นเดียว ก็เริ่มได้เลย!', line, button: 'ยืนยันอีเมล', url, note });
  await sendResend(env, user.email, `ยืนยันอีเมล ${SITE_CONFIG.name}`, text, html);
}

/** The "reset your password" mail (Thai), sent through Resend. Throws if Resend refuses it. */
export async function resetPasswordMail(env: Env, user: { email: string; name: string }, url: string): Promise<void> {
  const line = 'กดปุ่มด้านล่างเพื่อตั้งรหัสผ่านใหม่';
  const note = 'ลิงก์ใช้ได้ 1 ชั่วโมง ถ้าคุณไม่ได้ขอ ไม่ต้องทำอะไร รหัสเดิมยังใช้ได้';
  const text = ['ลืมรหัสผ่านใช่ไหม?', '', line, url, '', note].join('\n');
  const html = mailHtml(env, { bee: 'bee-thinking', title: 'ลืมรหัสผ่านใช่ไหม?', line, button: 'ตั้งรหัสผ่านใหม่', url, note });
  await sendResend(env, user.email, `รีเซ็ตรหัสผ่าน ${SITE_CONFIG.name}`, text, html);
}

/** A message from the team with added days (admin learner page): the team's words, the days and the new end date. */
export async function teamMessageMail(env: Env, to: string, message: string, days: number, until: number): Promise<void> {
  const d = new Date(until + 7 * 3_600_000);
  const end = `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
  const title = `ทีม ${SITE_CONFIG.name} เพิ่มให้ ${days} วัน`;
  const note = `ใช้ได้ถึง ${end}`;
  let url = '';
  try {
    url = new URL('/kru', env.BETTER_AUTH_URL).toString();
  } catch {
    url = '';
  }
  const text = [title, '', message, '', note, url].join('\n');
  const html = mailHtml(env, { bee: 'bee-contact-envelope', title, line: message, button: 'เปิดแอป', url, note });
  await sendResend(env, to, title, text, html);
}

/** A notification by email (trial ending, slip result): the notice's sticker, title, line and link. */
export async function noticeMail(env: Env, to: string, n: NoticeDraft): Promise<void> {
  let url = '';
  try {
    url = new URL(n.href ?? '/kru/notifications', env.BETTER_AUTH_URL).toString();
  } catch {
    url = '';
  }
  const note = 'ปิดอีเมลแจ้งเตือนได้ที่ ตั้งค่าการแจ้งเตือน ในแอป';
  const text = [n.title, '', n.body, url, '', note].join('\n');
  const html = mailHtml(env, { bee: n.art ?? NOTICE_ART[n.kind], title: n.title, line: n.body, button: n.go ?? `เปิด ${SITE_CONFIG.name}`, url, note });
  await sendResend(env, to, n.title, text, html);
}
