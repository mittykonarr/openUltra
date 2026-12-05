import { describe, expect, it } from 'vitest'
import { readinessSummary, sessionLoad, trainingLoadHistory, trainingLoadSummary } from './endurance-load.js'

describe('endurance training load', () => {
  it('uses duration times a valid 1–10 perceived-effort rating', () => {
    expect(sessionLoad({ durationSeconds: 2_700, perceivedExertion: 7 })).toBe(315)
    expect(sessionLoad({ min: 40, perceivedExertion: 5 })).toBe(200)
    expect(sessionLoad({ min: 40, perceivedExertion: 0 })).toBeNull()
    expect(sessionLoad({ min: 40 })).toBeNull()
  })

  it('compares rated sessions in the latest week with the prior four-week weekly average', () => {
    const result = trainingLoadSummary([
      { d: '2026-03-02', min: 60, perceivedExertion: 4 },
      { d: '2026-03-01', min: 30 },
      { d: '2026-02-23', min: 60, perceivedExertion: 2 },
      { d: '2026-02-10', min: 40, perceivedExertion: 3 },
      { d: '2026-01-26', min: 60, perceivedExertion: 10 },
      { d: '2026-03-03', min: 60, perceivedExertion: 10 }
    ], { today: '2026-03-02' })
    expect(result).toMatchObject({
      recentLoad: 240,
      baselineWeeklyLoad: 60,
      changePct: 300,
      recentRated: 1,
      baselineRated: 2,
      recentActivities: 2,
      baselineActivities: 2,
      trend: 'higher'
    })
  })

  it('does not interpret missing recent ratings as zero training load', () => {
    const result = trainingLoadSummary([
      { d: '2026-02-20', min: 60, perceivedExertion: 5 }
    ], { today: '2026-03-02' })
    expect(result.baselineWeeklyLoad).toBe(75)
    expect(result.changePct).toBeNull()
    expect(result.trend).toBeNull()
  })

  it('returns weekly rated load with coverage and excludes future activity', () => {
    expect(trainingLoadHistory([
      { sport: 'run', d: '2026-03-02', min: 30, perceivedExertion: 5 },
      { sport: 'ride', d: '2026-03-04', min: 45 },
      { sport: 'run', d: '2026-03-07', min: 20, perceivedExertion: 4 },
      { sport: 'run', d: '2026-03-08', min: 60, perceivedExertion: 10 }
    ], { today: '2026-03-07', weeks: 2 })).toEqual([
      { weekStart: '2026-02-23', load: 0, activities: 0, rated: 0, coveragePct: null },
      { weekStart: '2026-03-02', load: 230, activities: 3, rated: 2, coveragePct: 67 }
    ])
  })
})

describe('endurance readiness context', () => {
  it('compares daily-form check-ins without treating them as a medical score', () => {
    const oldDays = ['2026-01-27', '2026-02-01', '2026-02-10', '2026-02-23']
    const dayForm = Object.fromEntries(oldDays.map(d => [d, { energy: 2, sore: 4 }]))
    dayForm['2026-02-25'] = { energy: 5, sore: 1 }
    dayForm['2026-03-01'] = { energy: 4, sore: 1 }
    expect(readinessSummary({ dailyForm: true, dayForm }, { today: '2026-03-02' })).toMatchObject({
      enabled: true,
      recentCount: 2,
      recentAverage: 4.8,
      baselineCount: 4,
      baselineAverage: 2,
      trend: 'higher'
    })
  })

  it('respects disabled daily form and the Health module', () => {
    expect(readinessSummary({ dailyForm: false }, { today: '2026-03-02' }).enabled).toBe(false)
    expect(readinessSummary({ dailyForm: true, modules: { health: false } }, { today: '2026-03-02' }).enabled).toBe(false)
  })
})
