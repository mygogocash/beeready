/** The insight page's numbers from the app Worker (GET /api/admin/insights), and the words it shows. */

export const INSIGHT_DAYS = ['7', '30', '90', 'all'] as const
export type InsightDays = (typeof INSIGHT_DAYS)[number]

export type SourceKey = 'none' | 'instagram' | 'youtube' | 'facebook' | 'tiktok' | 'line' | 'other'
export type SourceCounts = { visits: number; freeStart: number; registerStart: number; registerDone: number; paid: number }
export type SourceRow = SourceCounts & { key: SourceKey; tags: (SourceCounts & { ref: string })[] }
export type Insights = {
  since: string | null
  /** Visits were added later than the other steps. */
  visitsSince: string | null
  steps: Record<string, number>
  sources: SourceRow[]
  tests: {
    taps: number
    tags: { ref: string; freeStart: number; freeDone: number; registerStart: number }[]
    payments: { plan: string; amount: number; method: string | null; at: number }[]
  }
}

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'
const nums = (v: unknown, keys: readonly string[]) => obj(v) && keys.every((k) => typeof v[k] === 'number' && Number.isFinite(v[k]))
const day = (v: unknown) => v === null || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))
const COUNTS = ['visits', 'freeStart', 'registerStart', 'registerDone', 'paid'] as const
const STEPS = ['free_start', 'free_done', 'register_start', 'register_done', 'lesson_start', 'quiz_done', 'plans_view', 'plan_click', 'paid'] as const

export function isInsights(b: unknown): b is Insights {
  if (!obj(b) || !day(b.since) || !day(b.visitsSince)) return false
  const t = b.tests
  return (
    nums(b.steps, STEPS) &&
    Array.isArray(b.sources) &&
    b.sources.every((s) => nums(s, COUNTS) && typeof s.key === 'string' && Array.isArray(s.tags) && s.tags.every((x: unknown) => nums(x, COUNTS) && typeof (x as { ref?: unknown }).ref === 'string')) &&
    obj(t) &&
    nums(t, ['taps']) &&
    Array.isArray(t.tags) &&
    t.tags.every((x) => nums(x, ['freeStart', 'freeDone', 'registerStart']) && typeof x.ref === 'string') &&
    Array.isArray(t.payments) &&
    t.payments.every((x) => nums(x, ['amount', 'at']) && typeof x.plan === 'string')
  )
}

/** The four parts of the way through the site; each step is compared with the first one of its part. */
export const GATES: { label: string; steps: { label: string; key: (typeof STEPS)[number] }[] }[] = [
  { label: 'ข้อสอบฟรี', steps: [{ label: 'เริ่มทำ', key: 'free_start' }, { label: 'ทำจบ', key: 'free_done' }] },
  { label: 'สมัครสมาชิก', steps: [{ label: 'เปิดหน้าสมัคร', key: 'register_start' }, { label: 'สมัครเสร็จ', key: 'register_done' }] },
  { label: 'บทเรียน', steps: [{ label: 'เปิดอ่าน', key: 'lesson_start' }, { label: 'ทำ “ลองทำ”', key: 'quiz_done' }] },
  { label: 'แพ็กเกจ', steps: [{ label: 'เปิดดู', key: 'plans_view' }, { label: 'กดเลือก', key: 'plan_click' }, { label: 'จ่ายเงิน', key: 'paid' }] },
]

/** Fewer tries than this say nothing about why people stop, so the page only asks to wait. */
export const ENOUGH = 30

export type NextStep = { title: string; text: string; bar: { label: string; value: number; of: number } }

/** What to do next: wait for enough tries, then point at the part where the largest share stops. */
export function nextStep(steps: Record<string, number>): NextStep {
  const n = (k: string) => steps[k] ?? 0
  const opened = n('register_start')
  const parts = [
    { from: 'free_start', to: 'free_done', where: 'ข้อสอบฟรี', bar: 'ทำข้อสอบฟรีจบ', advice: 'ลองทำข้อสอบฟรีเองบนมือถือ แล้วดูว่าข้อไหนทำให้อยากหยุด' },
    { from: 'register_start', to: 'register_done', where: 'หน้าสมัคร', bar: 'สมัครเสร็จ', advice: 'ลองสมัครเองบนมือถือ แล้วดูว่าช่องไหนกรอกยากหรือไม่จำเป็น' },
    { from: 'plans_view', to: 'paid', where: 'หน้าแพ็กเกจ', bar: 'จ่ายเงิน', advice: 'ลองเลือกแพ็กเกจจนถึงหน้าจ่ายเงิน แล้วดูว่าขั้นไหนไม่ชัด' },
  ]
    .filter((p) => n(p.from) >= ENOUGH)
    .sort((a, b) => n(a.to) / n(a.from) - n(b.to) / n(b.from))
  const worst = parts[0]
  if (worst) {
    const from = n(worst.from)
    const to = n(worst.to)
    return {
      title: `คนหยุดมากที่สุดที่${worst.where}`,
      text: `ไปต่อจนจบ ${to.toLocaleString('en-US')} จาก ${from.toLocaleString('en-US')} ครั้ง ${worst.advice}`,
      bar: { label: worst.bar, value: to, of: from },
    }
  }
  const done = n('register_done')
  return {
    title: opened === 0 ? 'ยังไม่มีใครเปิดหน้าสมัคร' : done === 0 ? 'ยังไม่มีใครสมัครจนเสร็จ' : `สมัครเสร็จแล้ว ${done} ครั้ง`,
    text:
      opened === 0
        ? 'ติดแท็กในลิงก์ที่ลงโพสต์ แล้วกลับมาดูว่าโพสต์ไหนพาคนมา'
        : `มีการเปิดหน้าสมัคร ${opened} ครั้ง แต่ตัวเลขยังน้อย จึงยังบอกไม่ได้ว่าติดตรงไหน รอให้ครบ ${ENOUGH} ครั้งก่อนตัดสินใจแก้หน้านี้`,
    bar: { label: 'เปิดหน้าสมัคร', value: opened, of: ENOUGH },
  }
}

export const SOURCE_TH: Record<SourceKey, { label: string; note: string }> = {
  none: { label: 'ไม่ทราบ', note: 'พิมพ์ BeeReady.ing เอง หรือมาจากลิงก์ที่ไม่ได้ติดแท็ก' },
  instagram: { label: 'Instagram', note: 'ลิงก์หน้าโปรไฟล์' },
  youtube: { label: 'YouTube', note: 'ลิงก์หน้าช่อง' },
  facebook: { label: 'Facebook', note: 'ลิงก์ในโพสต์และกลุ่ม' },
  tiktok: { label: 'TikTok', note: 'ใส่ลิงก์ในโปรไฟล์ได้เมื่อมีผู้ติดตาม 1,000 คน' },
  line: { label: 'LINE', note: 'ลิงก์ในแชตและเมนู' },
  other: { label: 'แท็กอื่น', note: 'แท็กที่ไม่ได้ขึ้นต้นด้วยชื่อช่องทาง' },
}
/** Shown only once somebody came from them. */
const QUIET: SourceKey[] = ['line', 'other']
export const shownSources = (rows: SourceRow[]) => rows.filter((r) => r.key in SOURCE_TH && (!QUIET.includes(r.key) || r.tags.length > 0))

// ---- the tagged link maker ----------------------------------------------------------------------

export const LINK_CHANNELS = [
  { key: 'fb', label: 'Facebook' },
  { key: 'ig', label: 'Instagram' },
  { key: 'yt', label: 'YouTube' },
  { key: 'tt', label: 'TikTok' },
  { key: 'line', label: 'LINE' },
] as const
export const LINK_PAGES = [
  { path: '/free', label: 'ข้อสอบฟรี' },
  { path: '/', label: 'หน้าแรก' },
  { path: '/register', label: 'สมัครสมาชิก' },
] as const
export type LinkChannel = (typeof LINK_CHANNELS)[number]['key']
export type LinkPage = (typeof LINK_PAGES)[number]['path']

/** The app accepts a-z, 0-9, _ and - in a tag, 40 characters at most (apps/worker/src/funnel.ts). */
const TAG_MAX = 40

/** A post name as it goes into the tag: spaces become dashes, anything else not allowed is dropped. */
export function postSlug(name: string, channel: LinkChannel): string {
  return name
    .toLowerCase()
    .replace(/[\s_-]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-/, '')
    .slice(0, TAG_MAX - channel.length - 1)
    .replace(/-$/, '')
}

/** The finished link, or null while there is no usable post name. */
export function taggedLink(channel: LinkChannel, page: LinkPage, name: string): string | null {
  const slug = postSlug(name, channel)
  return slug ? `https://beeready.ing${page}?ref=${channel}-${slug}` : null
}
