import { describe, expect, it } from 'vitest'
import { analyzeRun } from './endurance-analysis.js'

const trackFor = (distances, seconds, segment = 0) => distances.map((distance, index) => ({
  lat: 0,
  lon: distance / 111_194.92664455874,
  time: index * seconds * 1000,
  segment
}))

describe('route-based running analysis', () => {
  it('interpolates full kilometre splits and best efforts between GPS samples', () => {
    const track = trackFor([0, 500, 1000, 1500, 2000, 2500, 3000], 300)
    const analysis = analyzeRun(track)
    expect(analysis.splits).toHaveLength(3)
    expect(analysis.splits.map(split => split.durationSeconds)).toEqual([600, 600, 600])
    expect(analysis.bestEfforts[0]).toMatchObject({ label: '1 km', durationSeconds: 600 })
    expect(analysis.bestEfforts.find(effort => effort.label === '5 km')).toBeUndefined()
  })

  it('never joins disconnected GPX segments into a split or a best effort', () => {
    const track = [
      ...trackFor([0, 600, 1200], 300, 0),
      ...trackFor([0, 600, 1200], 300, 1).map(point => ({ ...point, time: point.time + 10_000_000 }))
    ]
    const analysis = analyzeRun(track)
    expect(analysis.splits).toHaveLength(2)
    expect(analysis.bestEfforts).toHaveLength(1)
    expect(analysis.bestEfforts[0]).toMatchObject({ label: '1 km', durationSeconds: 500 })
  })

  it('returns empty analysis for routes without enough timed points', () => {
    expect(analyzeRun([])).toEqual({ splits: [], bestEfforts: [] })
    expect(analyzeRun([{ lat: 0, lon: 0, time: 1 }])).toEqual({ splits: [], bestEfforts: [] })
  })
})
