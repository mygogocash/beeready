import { describe, expect, it } from 'vitest'

import { defaultSetting, settingProblems } from '../src/lib/kru-settings'

describe('kru settings validation', () => {
  it('starts at the built-in prices and accepts them, enforcing 10 THB minimum', () => {
    expect(defaultSetting('pricing')).toEqual({ month: 45, year: 245, yearList: 540 })
    expect(settingProblems('pricing', defaultSetting('pricing'))).toEqual([])
    expect(settingProblems('pricing', { month: 9, year: 245, yearList: 540 })[0]).toMatch(/from 10 to/)
  })
  it('names what is wrong for pricing', () => {
    expect(settingProblems('pricing', { month: 0, year: 245, yearList: 540 })[0]).toMatch(/Monthly price/)
    expect(settingProblems('pricing', { month: 45, year: 1.5, yearList: 540 })[0]).toMatch(/Yearly price/)
    expect(settingProblems('pricing', { month: 45, year: 600, yearList: 540 })[0]).toMatch(/at least/)
  })
  it('checks the free-period numbers', () => {
    expect(settingProblems('promo', defaultSetting('promo'))).toEqual([])
    expect(settingProblems('promo', { spots: 10, days: 0, trialDays: 7 })[0]).toMatch(/Promo days/)
  })
  it('checks sessions limit (1..20)', () => {
    expect(defaultSetting('sessions')).toEqual({ maxDevices: 2 })
    expect(settingProblems('sessions', { maxDevices: 1 })).toEqual([])
    expect(settingProblems('sessions', { maxDevices: 20 })).toEqual([])
    expect(settingProblems('sessions', { maxDevices: 0 })[0]).toMatch(/1 to 20/)
    expect(settingProblems('sessions', { maxDevices: 21 })[0]).toMatch(/1 to 20/)
    expect(settingProblems('sessions', { maxDevices: 2.5 })[0]).toMatch(/1 to 20/)
  })
  it('checks learning plan size and per-subject passPct', () => {
    expect(defaultSetting('learning')).toEqual({ dailyPlanSize: 10, subjectPassPct: {} })
    expect(settingProblems('learning', { dailyPlanSize: 15, subjectPassPct: { 'a-analysis': 65, 'a-english': 50 } })).toEqual([])
    expect(settingProblems('learning', { dailyPlanSize: 0, subjectPassPct: {} })[0]).toMatch(/1 to 50/)
    expect(settingProblems('learning', { dailyPlanSize: 51, subjectPassPct: {} })[0]).toMatch(/1 to 50/)
    expect(settingProblems('learning', { dailyPlanSize: 10, subjectPassPct: { 'a-analysis': 101 } })[0]).toMatch(/1 to 100/)
    expect(settingProblems('learning', { dailyPlanSize: 10, subjectPassPct: { 'BAD ID': 60 } })[0]).toMatch(/invalid/)
  })
  it('guards against null elements, non-string note, and >100 items', () => {
    expect(settingProblems('official-dates', [null])[0]).toMatch(/object/)
    expect(settingProblems('official-dates', [{ id: 'd1', type: 'exam', day: '2027-01-05', note: 123, confirmed: true }])[0]).toMatch(/note/)
    expect(settingProblems('official-dates', Array.from({ length: 101 }, () => ({})))[0]).toMatch(/At most 100/)
    expect(settingProblems('full-sets', [null])[0]).toMatch(/object/)
    expect(settingProblems('full-sets', Array.from({ length: 101 }, () => ({})))[0]).toMatch(/At most 100/)
  })
  it('validates OfficialDate.source strictly with isSafeHttpsUrl', () => {
    const base = { id: 'd1', type: 'exam', day: '2027-01-05', note: 'ประกาศ', confirmed: true }
    expect(settingProblems('official-dates', [{ ...base, source: 'https://www.moe.go.th/news' }])).toEqual([])
    expect(settingProblems('official-dates', [{ ...base, source: '' }])).toEqual([])
    expect(settingProblems('official-dates', [{ ...base, source: 'http://www.moe.go.th/news' }])[0]).toMatch(/https URL/)
    expect(settingProblems('official-dates', [{ ...base, source: 'javascript:alert(1)' }])[0]).toMatch(/https URL/)
    expect(settingProblems('official-dates', [{ ...base, source: 'https://evil.test/a b' }])[0]).toMatch(/https URL/)
  })
})
