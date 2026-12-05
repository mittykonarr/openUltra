import { describe, expect, it } from 'vitest'
import { formatDuration, formatPace, mergeActivitySummaries, paceSecondsPerKm, summarizeActivities } from './endurance.js'

describe('endurance activity summaries', () => {
  it('calculates pace only when run distance and duration are usable', () => {
    expect(paceSecondsPerKm({ sport: 'run', distanceMeters: 5000, durationSeconds: 1500 })).toBe(300)
    expect(paceSecondsPerKm({ sport: 'ride', distanceMeters: 5000, durationSeconds: 1500 })).toBeNull()
    expect(paceSecondsPerKm({ sport: 'run', distanceMeters: 0, durationSeconds: 1500 })).toBeNull()
    expect(paceSecondsPerKm({ sport: 'run', distanceMeters: 5000, durationSeconds: 0 })).toBeNull()
  })

  it('formats pace and duration without inventing values', () => {
    expect(formatPace(299.6)).toBe('5:00 /km')
    expect(formatPace(null)).toBeNull()
    expect(formatDuration(3661)).toBe('1h 1m')
    expect(formatDuration(3599)).toBe('59m')
    expect(formatDuration(NaN)).toBe('—')
  })

  it('summarizes only valid activities in Monday-based UTC weeks', () => {
    const now = Date.parse('2025-03-10T12:00:00Z')
    const summary = summarizeActivities([
      { sport: 'run', startedAt: '2025-03-08T08:00:00Z', durationSeconds: 1800, distanceMeters: 5000 },
      { sport: 'ride', startedAt: '2025-03-03T08:00:00Z', durationSeconds: 3600, distanceMeters: 20000 },
      { sport: 'run', startedAt: '2024-01-01T08:00:00Z', durationSeconds: 1000, distanceMeters: 1000 },
      { sport: 'run', startedAt: 'invalid', durationSeconds: 1000, distanceMeters: 1000 }
    ], { now, days: 30 })
    expect(summary.totals).toEqual({ activities: 2, durationSeconds: 5400, distanceMeters: 25000 })
    expect(summary.weekly.map(week => week.weekStart)).toEqual(['2025-03-03'])
  })

  it('merges local and server totals without losing overlapping weekly buckets', () => {
    const merged = mergeActivitySummaries(
      { totals: { activities: 2, durationSeconds: 1200, distanceMeters: 5000 }, weekly: [{ weekStart: '2025-03-03', activities: 2, durationSeconds: 1200, distanceMeters: 5000 }] },
      { totals: { activities: 1, durationSeconds: 600, distanceMeters: 2000 }, weekly: [{ weekStart: '2025-03-03', activities: 1, durationSeconds: 600, distanceMeters: 2000 }] }
    )
    expect(merged.totals).toEqual({ activities: 3, durationSeconds: 1800, distanceMeters: 7000 })
    expect(merged.weekly).toEqual([{ weekStart: '2025-03-03', activities: 3, durationSeconds: 1800, distanceMeters: 7000 }])
  })
})
