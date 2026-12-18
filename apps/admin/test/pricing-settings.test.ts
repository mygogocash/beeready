import { describe, expect, it } from 'vitest'

import { defaultSetting, settingProblems } from '../src/lib/kru-settings'

describe('pricing setting', () => {
  it('starts at the built-in prices and accepts them', () => {
    expect(defaultSetting('pricing')).toEqual({ month: 45, year: 245, yearList: 540 })
    expect(settingProblems('pricing', defaultSetting('pricing'))).toEqual([])
  })
  it('names what is wrong', () => {
    expect(settingProblems('pricing', { month: 0, year: 245, yearList: 540 })[0]).toMatch(/Monthly price/)
    expect(settingProblems('pricing', { month: 45, year: 1.5, yearList: 540 })[0]).toMatch(/Yearly price/)
    expect(settingProblems('pricing', { month: 45, year: 600, yearList: 540 })[0]).toMatch(/at least/)
  })
  it('checks the free-period numbers', () => {
    expect(settingProblems('promo', defaultSetting('promo'))).toEqual([])
    expect(settingProblems('promo', { spots: 10, days: 0, trialDays: 7 })[0]).toMatch(/Promo days/)
  })
})
