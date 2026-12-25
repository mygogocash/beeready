/**
 * The official teaching majors (วิชาเอก) supported in BeeReady: the 14 of Wave 2, plus major-15
 * (ประถมศึกษา), split from major-07 because ปฐมวัย and ประถม are separate majors in the exam.
 * major-07 keeps its combined title until its ประถม sets move to major-15 in the question bank;
 * a later change renames it to ปฐมวัย. Ids never change, so saved profiles stay valid.
 */

export const KRU_MAJOR_IDS = [
  'major-01',
  'major-02',
  'major-03',
  'major-04',
  'major-05',
  'major-06',
  'major-07',
  'major-08',
  'major-09',
  'major-10',
  'major-11',
  'major-12',
  'major-13',
  'major-14',
  'major-15',
] as const;

export type KruMajorId = (typeof KRU_MAJOR_IDS)[number];

export const KRU_MAJOR_CODES = [
  'MAJOR_01',
  'MAJOR_02',
  'MAJOR_03',
  'MAJOR_04',
  'MAJOR_05',
  'MAJOR_06',
  'MAJOR_07',
  'MAJOR_08',
  'MAJOR_09',
  'MAJOR_10',
  'MAJOR_11',
  'MAJOR_12',
  'MAJOR_13',
  'MAJOR_14',
  'MAJOR_15',
] as const;

export type KruMajorCode = (typeof KRU_MAJOR_CODES)[number];

export interface KruMajorInfo {
  id: KruMajorId;
  code: KruMajorCode;
  title: string;
  shortTitle: string;
}

export const KRU_MAJORS: readonly KruMajorInfo[] = [
  { id: 'major-01', code: 'MAJOR_01', title: 'ภาษาไทย', shortTitle: 'ภาษาไทย' },
  { id: 'major-02', code: 'MAJOR_02', title: 'คณิตศาสตร์', shortTitle: 'คณิตศาสตร์' },
  { id: 'major-03', code: 'MAJOR_03', title: 'วิทยาศาสตร์ทั่วไป ฟิสิกส์ เคมี ชีววิทยา', shortTitle: 'วิทยาศาสตร์' },
  { id: 'major-04', code: 'MAJOR_04', title: 'ภาษาอังกฤษและภาษาต่างประเทศ', shortTitle: 'ภาษาอังกฤษ' },
  { id: 'major-05', code: 'MAJOR_05', title: 'สังคมศึกษา ประวัติศาสตร์ พระพุทธศาสนา', shortTitle: 'สังคมศึกษา' },
  { id: 'major-06', code: 'MAJOR_06', title: 'คอมพิวเตอร์ เทคโนโลยีดิจิทัล และโสตทัศนศึกษา', shortTitle: 'คอมพิวเตอร์' },
  { id: 'major-07', code: 'MAJOR_07', title: 'การศึกษาปฐมวัยและประถมศึกษา', shortTitle: 'ปฐมวัย/ประถม' },
  // Listed next to major-07 so the picker shows the two together.
  { id: 'major-15', code: 'MAJOR_15', title: 'การศึกษาประถมศึกษา', shortTitle: 'ประถมศึกษา' },
  { id: 'major-08', code: 'MAJOR_08', title: 'พลศึกษา สุขศึกษา และศิลปะ ดนตรีไทย นาฏศิลป์', shortTitle: 'พลศึกษา/ศิลปะ' },
  { id: 'major-09', code: 'MAJOR_09', title: 'การงานอาชีพ เกษตร คหกรรม ธุรกิจ และอาชีวศึกษา', shortTitle: 'การงานอาชีพ' },
  { id: 'major-10', code: 'MAJOR_10', title: 'การศึกษาพิเศษ จิตวิทยาแนะแนว และบรรณารักษ์', shortTitle: 'การศึกษาพิเศษ' },
  { id: 'major-11', code: 'MAJOR_11', title: 'ภาษาจีน', shortTitle: 'ภาษาจีน' },
  { id: 'major-12', code: 'MAJOR_12', title: 'ภาษาญี่ปุ่น', shortTitle: 'ภาษาญี่ปุ่น' },
  { id: 'major-13', code: 'MAJOR_13', title: 'ดนตรีสากล', shortTitle: 'ดนตรีสากล' },
  { id: 'major-14', code: 'MAJOR_14', title: 'อุตสาหกรรมศิลป์', shortTitle: 'อุตสาหกรรมศิลป์' },
] as const;

const MAJOR_BY_ID = new Map<string, KruMajorInfo>(KRU_MAJORS.map((m) => [m.id, m]));
const MAJOR_BY_CODE = new Map<string, KruMajorInfo>(KRU_MAJORS.map((m) => [m.code, m]));

export function isKruMajorId(value: unknown): value is KruMajorId {
  return typeof value === 'string' && MAJOR_BY_ID.has(value);
}

export function kruMajor(id: string): KruMajorInfo | undefined {
  return MAJOR_BY_ID.get(id);
}

export function kruMajorByCode(code: string): KruMajorInfo | undefined {
  return MAJOR_BY_CODE.get(code);
}
