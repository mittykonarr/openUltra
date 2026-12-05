import FitParser from 'fit-file-parser'
import { describe, expect, it } from 'vitest'
import { workoutStepsForSession } from './endurance-plan.js'
import { fitCrc, fitTime } from './fit-export.js'
import { runningWorkoutFileName, runningWorkoutFit } from './fit-workout.js'

const session = {
  id: 'plan-2026-03-03',
  date: '2026-03-03',
  phase: 'Build',
  type: 'Steady intervals',
  distanceKm: 6.1
}

describe('running FIT workout export', () => {
  it('encodes a Garmin-compatible running workout with steps matching the planned distance', async () => {
    const bytes = runningWorkoutFit(session, { createdAt: Date.parse('2026-03-01T00:00:00Z') })
    const parsed = await new FitParser({ force: false, strict: true }).parseAsync(bytes.buffer)

    expect(fitCrc(bytes)).toBe(0)
    expect(parsed.messages.file_id[0]).toMatchObject({ type: 'workout', time_created: new Date('2026-03-01T00:00:00.000Z') })
    expect(parsed.messages.workout[0]).toMatchObject({ sport: 'running', num_valid_steps: 11, wkt_name: 'Build Steady intervals' })
    expect(parsed.messages.workout_step).toHaveLength(11)
    expect(parsed.messages.workout_step.map(step => step.intensity)).toEqual([
      'warmup', 'interval', 'rest', 'interval', 'rest', 'interval', 'rest', 'interval', 'rest', 'interval', 'cooldown'
    ])
    expect(parsed.messages.workout_step.reduce((sum, step) => sum + step.duration_value, 0)).toBe(610_000)
    expect(parsed.messages.workout_step.map(step => step.message_index.value)).toEqual(Array.from({ length: 11 }, (_, index) => index))
    expect(parsed.messages.workout_step[0].duration_type).toBe('distance')
    expect(parsed.messages.workout_step[0].target_type).toBe('open')
    expect(parsed.messages.workout_step[1].notes).toContain('Controlled steady effort')
  })

  it('exports single-step easy runs and derives safe, stable filenames', async () => {
    const easy = { ...session, type: 'Easy run', phase: 'Base', distanceKm: 4 }
    const parsed = await new FitParser({ force: false, strict: true }).parseAsync(runningWorkoutFit(easy).buffer)
    expect(parsed.messages.workout_step).toHaveLength(1)
    expect(parsed.messages.workout_step[0]).toMatchObject({ wkt_step_name: 'Easy run', intensity: 'active', duration_value: 400_000 })
    expect(runningWorkoutFileName(session)).toBe('openultra-2026-03-03-steady-intervals.fit')
    expect(workoutStepsForSession(session).reduce((sum, step) => sum + step.distanceMeters, 0)).toBe(6100)
  })

  it('rejects invalid planned runs and emits a valid FIT timestamp', () => {
    expect(() => runningWorkoutFit({ ...session, distanceKm: 0 })).toThrow(/cannot be exported/)
    expect(() => runningWorkoutFit(session, { createdAt: NaN })).toThrow(/creation time/)
    expect(fitTime(Date.parse('2026-03-01T00:00:00Z'))).toBeGreaterThan(0)
  })
})
