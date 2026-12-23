/**
 * A password that is easy to guess is refused on sign-up and on a new password, by the Worker and
 * (to tell the learner earlier) by the forms. Length (8 to 128) is Better Auth's own rule; this adds
 * the plain cases: only one repeated character, a run such as 12345678 or abcdefgh, only digits that
 * make a short number, and the passwords everyone tries first.
 */
const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'qwertyui', 'qwerty123', 'qwertyuiop',
  'iloveyou', 'letmein1', 'welcome1', 'admin123', 'abc12345', 'abcd1234', '11111111', '00000000', '123123123',
  'beeready', 'beeready1', 'beeready123', 'monkey123', 'dragon123', 'football', 'baseball', 'sunshine',
  'princess', 'superman', 'asdfghjk', 'zxcvbnm1', '1q2w3e4r', '1qaz2wsx',
]);

export function isWeakPassword(password: string): boolean {
  const p = password.toLowerCase();
  if (COMMON.has(p)) return true;
  if (/^(.)\1+$/.test(p)) return true; // one character repeated
  // Digits only and no more than 10 long: a number anyone can run through (12345678, 20251225).
  if (/^\d+$/.test(p) && p.length <= 10) return true;
  // A straight run up or down: 12345678, 87654321, abcdefgh.
  if (p.length >= 8) {
    let up = true;
    let down = true;
    for (let i = 1; i < p.length; i++) {
      const d = p.charCodeAt(i) - p.charCodeAt(i - 1);
      if (d !== 1) up = false;
      if (d !== -1) down = false;
    }
    if (up || down) return true;
  }
  return false;
}

export const WEAK_PASSWORD_MESSAGE = 'รหัสผ่านเดาง่ายเกินไป ลองผสมตัวอักษรกับตัวเลขหรือใช้ประโยคสั้น ๆ';
