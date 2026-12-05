import { describe, expect, it } from 'vitest'
import { adaptPlanForRecentAdherence, buildEndurancePlan, planAdherence, recentWeeklyRunDistance, workoutStepsForSession } from './endurance-plan.js'

const startDate = '2026-03-02'

describe('endurance training plans', () => {
  it('estimates recent running volume without mixing other sports or future activities', () => {
    const now = Date.parse('2026-03-01T00:00:00Z')
    expect(recentWeeklyRunDistance([
      { sport: 'run', d: '2026-02-20', km: 8 },
      { sport: 'ride', d: '2026-02-21', km: 40 },
      { sport: 'run', d: '2026-03-02', km: 12 }
    ], { now })).toBe(2)
  })

  it('builds a dated plan with recovery and taper weeks and conservative effort guidance', () => {
    const plan = buildEndurancePlan({ goal: '10k', raceDate: '2026-04-27', startDate, weeklyKm: 20, daysPerWeek: 3 })
    expect(plan.sessions).toHaveLength(24)
    expect(plan.sessions.filter(session => session.week === 0)).toHaveLength(3)
    expect(plan.sessions.find(session => session.type === 'Long run').date).toBe('2026-03-08')
    expect(plan.sessions.find(session => session.type === 'Steady intervals').effort).toContain('controlled')
    expect(plan.sessions.some(session => session.phase === 'Recovery')).toBe(true)
    expect(plan.sessions.filter(session => session.phase === 'Taper').length).toBe(6)
  })

  it('prescribes phase-specific intervals that add up to the planned run distance', () => {
    const base = workoutStepsForSession({ type: 'Steady intervals', phase: 'Base', distanceKm: 5.2 })
    const build = workoutStepsForSession({ type: 'Steady intervals', phase: 'Build', distanceKm: 6.1 })
    const recovery = workoutStepsForSession({ type: 'Steady intervals', phase: 'Recovery', distanceKm: 4.8 })

    expect(base.filter(step => step.intensity === 'interval')).toHaveLength(4)
    expect(build.filter(step => step.intensity === 'interval')).toHaveLength(5)
    expect(recovery.filter(step => step.intensity === 'interval')).toHaveLength(3)
    for (const [steps, km] of [[base, 5.2], [build, 6.1], [recovery, 4.8]]) {
      expect(steps.reduce((sum, step) => sum + step.distanceMeters, 0)).toBe(Math.round(km * 1000))
    }
    expect(workoutStepsForSession({ type: 'Easy run', distanceKm: 3 }).map(step => step.intensity)).toEqual(['active'])
    expect(workoutStepsForSession({ type: 'Easy run', distanceKm: 0.05 })).toEqual([])
  })

  it('grades completed, shortened, and missed sessions from logged runs', () => {
    const plan = buildEndurancePlan({ goal: '5k', raceDate: '2026-03-30', startDate, weeklyKm: 18 })
    const result = planAdherence(plan, [
      { sport: 'run', d: '2026-03-03', km: 8 },
      { sport: 'run', d: '2026-03-05', km: 1 }
    ], { today: '2026-03-10' })
    expect(result.sessions.find(session => session.date === '2026-03-03').status).toBe('completed')
    expect(result.sessions.find(session => session.date === '2026-03-05').status).toBe('short')
    expect(result.sessions.find(session => session.date === '2026-03-08').status).toBe('missed')
    expect(result.adherence).toBe(50)
  })

  it('reduces upcoming distances after low adherence and never adapts the same week twice', () => {
    const plan = buildEndurancePlan({ goal: '5k', raceDate: '2026-04-27', startDate, weeklyKm: 18 })
    const today = '2026-03-16'
    const before = plan.sessions.find(session => session.weekStart === '2026-03-16').distanceKm
    const adapted = adaptPlanForRecentAdherence(plan, [], { today })
    expect(adapted.sessions.find(session => session.weekStart === '2026-03-16').distanceKm).toBe(Math.round(before * 0.9 * 10) / 10)
    expect(adaptPlanForRecentAdherence(adapted, [], { today })).toBe(adapted)
  })

  it('rejects unsupported goals, unsafe schedule sizes, and dates outside the plan window', () => {
    expect(() => buildEndurancePlan({ goal: 'ultra', raceDate: '2026-04-27', startDate, weeklyKm: 20 })).toThrow()
    expect(() => buildEndurancePlan({ goal: '5k', raceDate: '2026-03-16', startDate, weeklyKm: 20 })).toThrow()
    expect(() => buildEndurancePlan({ goal: '5k', raceDate: '2026-04-27', startDate, weeklyKm: 20, daysPerWeek: 7 })).toThrow()
  })
})
