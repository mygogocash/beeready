import type { Env } from '../env';

const DEFAULT_FROM = 'BeeReady <noreply@formulal.cc>';

/** Escapes text for the HTML part. */
function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** The "confirm your email" mail (Thai), sent through Resend. Throws if Resend refuses it. */
export async function verificationMail(env: Env, user: { email: string; name: string }, url: string): Promise<void> {
  if (!env.RESEND_API_KEY) throw new Error('RESEND_API_KEY missing');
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
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM || DEFAULT_FROM, to: [user.email], subject: 'ยืนยันอีเมลสำหรับ BeeReady', text, html }),
  });
  // Counts only in logs: no address.
  if (!res.ok) throw new Error(`resend ${res.status}`);
}
