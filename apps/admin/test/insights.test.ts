import { describe, expect, it } from 'vitest'

import { type Insights, isInsights, nextStep, postSlug, shownSources, taggedLink } from '@/lib/insights'

const steps = { free_start: 6, free_done: 1, register_start: 6, register_done: 0, lesson_start: 2, quiz_done: 0, plans_view: 6, plan_click: 5, paid: 0 }
const row = (key: string, tags: unknown[] = []) => ({ key, visits: 0, freeStart: 0, registerStart: 0, registerDone: 0, paid: 0, tags })
const body = { since: '2026-12-24', visitsSince: null, steps, sources: [row('none'), row('line'), row('facebook')], tests: { taps: 0, tags: [], payments: [] } } as Insights

describe('insights', () => {
  it('accepts only a complete answer', () => {
    expect(isInsights(body)).toBe(true)
    expect(isInsights({ ...body, since: null })).toBe(true)
    expect(isInsights({ ...body, steps: { ...steps, paid: undefined } })).toBe(false)
    expect(isInsights({ ...body, sources: [{ key: 'none' }] })).toBe(false)
    expect(isInsights({ ...body, visitsSince: '2027-01-02' })).toBe(true)
    expect(isInsights({ ...body, visitsSince: undefined })).toBe(false)
    expect(isInsights({ ...body, tests: null })).toBe(false)
    expect(isInsights(null)).toBe(false)
  })

  it('asks to wait while there are too few tries', () => {
    expect(nextStep(steps)).toMatchObject({ title: 'ยังไม่มีใครสมัครจนเสร็จ', bar: { value: 6, of: 30 } })
    expect(nextStep({ ...steps, register_done: 2 }).title).toBe('สมัครเสร็จแล้ว 2 ครั้ง')
    expect(nextStep({}).title).toBe('ยังไม่มีใครเปิดหน้าสมัคร')
  })

  it('points at the part where the largest share stops once there are enough tries', () => {
    const r = nextStep({ ...steps, free_start: 100, free_done: 60, register_start: 40, register_done: 10 })
    expect(r).toMatchObject({ title: 'คนหยุดมากที่สุดที่หน้าสมัคร', bar: { value: 10, of: 40 } })
    expect(nextStep({ ...steps, free_start: 40, free_done: 4 }).title).toBe('คนหยุดมากที่สุดที่ข้อสอบฟรี')
  })

  it('shows LINE and other tags only once somebody came from them', () => {
    expect(shownSources(body.sources).map((r) => r.key)).toEqual(['none', 'facebook'])
    const line = { ...row('line'), tags: [{ ...row('line'), ref: 'line-menu' }] } as unknown as Insights['sources'][number]
    expect(shownSources([line]).map((r) => r.key)).toEqual(['line'])
  })

  it('makes links the app can count', () => {
    expect(taggedLink('fb', '/free', 'New Year')).toBe('https://beeready.ing/free?ref=fb-new-year')
    expect(taggedLink('line', '/', 'menu')).toBe('https://beeready.ing/?ref=line-menu')
    expect(taggedLink('ig', '/register', 'ปีใหม่')).toBeNull()
    expect(taggedLink('ig', '/register', ' - ')).toBeNull()
    expect(postSlug('--Set_1  (ก)!', 'yt')).toBe('set-1')
    const long = new URL(taggedLink('line', '/free', 'a'.repeat(60))!).searchParams.get('ref')!
    expect(long).toHaveLength(40)
    expect(long).toMatch(/^[a-z0-9_-]{1,40}$/)
  })
})
