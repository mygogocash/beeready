/**
 * What the ครูผู้ช่วย app tells a learner when a request fails, by the API's error code (or Better
 * Auth's code on sign-in and sign-up) and HTTP status. One place, so every toast and form message
 * says the same thing for the same failure. status 0 = no answer at all (offline, DNS, CORS).
 */
const BY_CODE: Record<string, string> = {
  unauthorized: 'หมดเวลาการเข้าสู่ระบบ กรุณาเข้าสู่ระบบอีกครั้ง',
  account_required: 'กรุณาเข้าสู่ระบบหรือสมัครก่อนใช้งานส่วนนี้',
  account_changed: 'บัญชีที่เข้าสู่ระบบเปลี่ยนไป (อาจมีการเข้าสู่ระบบในแท็บอื่น) โหลดหน้านี้ใหม่หรือเข้าสู่ระบบอีกครั้ง',
  profile_required: 'กรอกข้อมูลส่วนตัวให้เสร็จก่อนเริ่มเรียนหรือฝึกทำโจทย์',
  trial_ended: 'ทดลองใช้ฟรีครบกำหนดแล้ว เลือกแพ็กเกจเพื่อเรียนต่อ',
  time_up: 'หมดเวลาทำชุดนี้แล้ว กดส่งคำตอบได้เลย',
  already_finished: 'ชุดนี้ส่งคำตอบไปแล้ว',
  stale_page: 'ชุดนี้เปิดทำต่ออยู่ในหน้าอื่นหรืออุปกรณ์อื่น คำตอบในหน้านี้จะไม่ถูกบันทึก โหลดหน้านี้ใหม่เพื่อทำต่อ',
  not_found: 'ไม่พบข้อมูลนี้ อาจถูกลบหรือยังไม่เปิดให้ใช้',
  too_many_requests: 'ทำรายการถี่เกินไป รอสักครู่แล้วลองใหม่',
  too_many_marks: 'ปฏิทินเต็มแล้ว ลบรายการเก่าก่อนเพิ่มใหม่',
  too_many_exports: 'ดาวน์โหลดข้อมูลบ่อยเกินไป ลองใหม่ภายหลัง',
  maintenance: 'ระบบกำลังปรับปรุงชั่วคราว ลองใหม่อีกครั้งในไม่ช้า',
  invalid_origin: 'เปิดหน้านี้จากลิงก์ของ BeeReady แล้วลองอีกครั้ง',
  invalid_answers: 'คำตอบไม่ถูกต้อง โหลดหน้าใหม่แล้วลองอีกครั้ง',
  quiz_changed: 'คำถามชุดนี้มีการปรับปรุง โหลดหน้าใหม่แล้วทำอีกครั้ง',
  question_not_in_set: 'คำตอบไม่ตรงกับชุดข้อสอบ โหลดหน้าใหม่แล้วลองอีกครั้ง',
  invalid_mark: 'ข้อมูลในปฏิทินไม่ถูกต้อง ตรวจแล้วลองอีกครั้ง',
  invalid_profile: 'ข้อมูลส่วนตัวไม่ถูกต้อง ตรวจแล้วลองอีกครั้ง',
  session_evicted: 'บัญชีนี้มีการเข้าสู่ระบบจากอุปกรณ์อื่นเกินจำนวนที่กำหนด จึงออกจากระบบในอุปกรณ์นี้แล้ว',
  no_mistakes: 'ยังไม่มีข้อที่เคยตอบผิดให้ทบทวน',
  no_daily_questions: 'ยังไม่มีคำถามสำหรับแผนฝึกวันนี้',
  invalid_reset_token: 'ลิงก์ตั้งรหัสผ่านใหม่ไม่ถูกต้องหรือหมดอายุแล้ว ขอลิงก์ใหม่อีกครั้ง',
  // Better Auth
  INVALID_EMAIL_OR_PASSWORD: 'อีเมลหรือรหัสผ่านไม่ถูกต้อง',
  EMAIL_NOT_VERIFIED: 'ยังไม่ได้ยืนยันอีเมล เราพยายามส่งลิงก์ยืนยันไปที่อีเมลแล้ว ถ้าไม่ได้รับ ลองเข้าสู่ระบบอีกครั้งเพื่อขอลิงก์ใหม่ แล้วกดลิงก์ยืนยันก่อนเข้าสู่ระบบ',
  USER_ALREADY_EXISTS: 'อีเมลนี้มีบัญชีอยู่แล้ว ลองเข้าสู่ระบบแทน',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'อีเมลนี้มีบัญชีอยู่แล้ว ลองเข้าสู่ระบบแทน',
  INVALID_EMAIL: 'อีเมลไม่ถูกต้อง',
  PASSWORD_TOO_SHORT: 'รหัสผ่านอย่างน้อย 8 ตัว',
  PASSWORD_TOO_LONG: 'รหัสผ่านยาวเกินไป',
  PASSWORD_TOO_WEAK: 'รหัสผ่านเดาง่ายเกินไป ลองผสมตัวอักษรกับตัวเลขหรือใช้ประโยคสั้น ๆ',
};

export const KRU_ERROR_OFFLINE = 'เชื่อมต่ออินเทอร์เน็ตไม่ได้ ตรวจการเชื่อมต่อแล้วลองอีกครั้ง';
export const KRU_ERROR_SERVER = 'ระบบขัดข้องชั่วคราว ลองใหม่อีกครั้งในไม่ช้า';
export const KRU_ERROR_INVALID = 'ข้อมูลไม่ถูกต้อง โหลดหน้าใหม่แล้วลองอีกครั้ง';

/** The learner-facing message for a failed request; `fallback` for anything not known. */
export function kruErrorMessage(status: number, code: string | null | undefined, fallback = 'ทำรายการไม่สำเร็จ ลองอีกครั้ง'): string {
  if (code && BY_CODE[code]) return BY_CODE[code];
  if (status === 0) return KRU_ERROR_OFFLINE;
  if (status === 429) return BY_CODE.too_many_requests!;
  if (status === 401) return BY_CODE.unauthorized!;
  if (status >= 500) return KRU_ERROR_SERVER;
  if (code?.startsWith('invalid_') || status === 400) return KRU_ERROR_INVALID;
  return fallback;
}
