import type { Env } from '../env';

const DEFAULT_FROM = 'BeeReady <noreply@formulal.cc>';

const RESEND_TIMEOUT_MS = 10_000;

/** Escapes text for the HTML part. */
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

async function sendResend(env: Env, to: string, subject: string, text: string, html: string): Promise<void> {
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY missing');
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM || DEFAULT_FROM, to: [to], subject, text, html }),
    signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
  });
  await res.body?.cancel().catch(() => {});
  // Counts only in logs: no address.
  if (!res.ok) throw new Error(`resend ${res.status}`);
}

/** The "confirm your email" mail (Thai), sent through Resend. Throws if Resend refuses it. */
export async function verificationMail(env: Env, user: { email: string; name: string }, url: string): Promise<void> {
  const name = user.name?.trim() || 'คุณ';
  const text = [
    `สวัสดี ${name}`,
    '',
    'ยืนยันอีเมลเพื่อเริ่มใช้ BeeReady ครูผู้ช่วย กดลิงก์นี้ (ใช้ได้ภายใน 24 ชั่วโมง):',
    url,
    '',
    'ถ้าคุณไม่ได้สมัคร ไม่ต้องทำอะไร บัญชีที่ไม่ได้ยืนยันจะถูกลบเอง',
  ].join('\n');
  const html =
    `<p>สวัสดี ${esc(name)}</p>` +
    '<p>ยืนยันอีเมลเพื่อเริ่มใช้ BeeReady ครูผู้ช่วย (ลิงก์ใช้ได้ภายใน 24 ชั่วโมง)</p>' +
    `<p><a href="${esc(url)}">ยืนยันอีเมล</a></p>` +
    '<p>ถ้าคุณไม่ได้สมัคร ไม่ต้องทำอะไร บัญชีที่ไม่ได้ยืนยันจะถูกลบเอง</p>';
  await sendResend(env, user.email, 'ยืนยันอีเมลสำหรับ BeeReady', text, html);
}

/** The "reset your password" mail (Thai), sent through Resend. Throws if Resend refuses it. */
export async function resetPasswordMail(env: Env, user: { email: string; name: string }, url: string): Promise<void> {
  const name = user.name?.trim() || 'คุณ';
  const text = [
    `สวัสดี ${name}`,
    '',
    'มีคำขอตั้งรหัสผ่านใหม่สำหรับบัญชี BeeReady ของคุณ กดลิงก์นี้ (ใช้ได้ภายใน 1 ชั่วโมง):',
    url,
    '',
    'ถ้าคุณไม่ได้เป็นผู้ขอตั้งรหัสผ่านใหม่ สามารถเพิกเฉยอีเมลนี้ได้ รหัสผ่านเดิมของคุณจะไม่เปลี่ยนแปลง',
  ].join('\n');
  const html =
    `<p>สวัสดี ${esc(name)}</p>` +
    '<p>มีคำขอตั้งรหัสผ่านใหม่สำหรับบัญชี BeeReady ของคุณ (ลิงก์ใช้ได้ภายใน 1 ชั่วโมง)</p>' +
    `<p><a href="${esc(url)}">ตั้งรหัสผ่านใหม่</a></p>` +
    '<p>ถ้าคุณไม่ได้เป็นผู้ขอตั้งรหัสผ่านใหม่ สามารถเพิกเฉยอีเมลนี้ได้ รหัสผ่านเดิมของคุณจะไม่เปลี่ยนแปลง</p>';
  await sendResend(env, user.email, 'ตั้งรหัสผ่านใหม่สำหรับ BeeReady', text, html);
}
