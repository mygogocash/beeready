/**
 * A password that is easy to guess is refused on sign-up and on a new password, by the Worker and
 * (to tell the learner earlier) by the forms. Length (8 to 128) is Better Auth's own rule; this adds
 * the plain cases: only one repeated character, a run such as 12345678 or abcdefgh, only digits that
 * make a short number, and the passwords everyone tries first.
 */
const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'password1234', 'password123!', 'password!',
  'passw0rd', 'passw0rd1', 'p@ssword', 'p@ssw0rd', 'p@ssword1',
  'qwertyui', 'qwerty12', 'qwerty123', 'qwerty1234', 'qwertyuiop',
  'iloveyou', 'iloveyou1', 'letmein1', 'letmein123', 'welcome1', 'welcome123',
  'admin123', 'admin1234', 'admin123!', 'administrator',
  'abc12345', 'abcd1234', '11111111', '00000000', '123123123', '12345678a', '123456789a', 'a12345678',
  'beeready', 'beeready1', 'beeready123',
  'monkey123', 'dragon123', 'football', 'baseball', 'sunshine',
  'princess', 'superman', 'asdfghjk', 'asdfghjkl', 'zxcvbnm1', '1q2w3e4r', '1qaz2wsx', 'zaq12wsx',
]);

function isWeakCandidate(p: string): boolean {
  if (!p) return true;
  if (COMMON.has(p)) return true;
  if (/^(.{1,4})\1+$/.test(p)) return true; // repeated 1-4 char pattern (e.g. aaaaaaaa, abababab, 12341234)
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

export function isWeakPassword(password: string): boolean {
  const raw = password.normalize('NFKC').toLowerCase();
  const trimmed = raw.trim();
  return isWeakCandidate(raw) || (trimmed !== raw && isWeakCandidate(trimmed));
}

export const WEAK_PASSWORD_MESSAGE = 'รหัสผ่านเดาง่ายเกินไป ลองผสมตัวอักษรกับตัวเลขหรือใช้ประโยคสั้น ๆ';
