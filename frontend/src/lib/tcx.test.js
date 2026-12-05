import { describe, expect, it } from 'vitest'
import { parseTcx } from './tcx.js'

const point = (time, lon, ele = 10) => `<Trackpoint><Time>${time}</Time><Position><LatitudeDegrees>51.5</LatitudeDegrees><LongitudeDegrees>${lon}</LongitudeDegrees></Position><AltitudeMeters>${ele}</AltitudeMeters></Trackpoint>`
const start = '2026-03-01T08:00:00.000Z'
const tcx = `<TrainingCenterDatabase><Activities><Activity Sport="Running"><Id>${start}</Id>
  <Lap StartTime="${start}"><TotalTimeSeconds>600</TotalTimeSeconds><DistanceMeters>1000</DistanceMeters>
    <AverageHeartRateBpm><Value>145</Value></AverageHeartRateBpm>
    <MaximumHeartRateBpm><Value>172</Value></MaximumHeartRateBpm>
    <Track><Trackpoint><Time>${start}</Time><Position><LatitudeDegrees>51.5</LatitudeDegrees><LongitudeDegrees>0</LongitudeDegrees></Position><AltitudeMeters>10</AltitudeMeters></Trackpoint>
    ${point('2026-03-01T08:05:00.000Z', '0.0145', 15)}</Track>
  </Lap>
  <Lap StartTime="2026-03-01T08:10:00.000Z"><TotalTimeSeconds>600</TotalTimeSeconds><DistanceMeters>1000</DistanceMeters>
    <Track><Trackpoint><Time>2026-03-01T08:10:00.000Z</Time><Position><LatitudeDegrees>51.5</LatitudeDegrees><LongitudeDegrees>0.02</LongitudeDegrees></Position><AltitudeMeters>14</AltitudeMeters></Trackpoint>
      ${point('2026-03-01T08:15:00.000Z', '0.0345', 18)}</Track>
  </Lap>
</Activity></Activities></TrainingCenterDatabase>`

describe('TCX import', () => {
  it('reads running laps, GPS segments, heart rate, and route analysis', () => {
    const activity = parseTcx(tcx)
    expect(activity).toMatchObject({
      sport: 'run',
      startedAt: start,
      durationSeconds: 1200,
      distanceMeters: 2000,
      avgHeartRate: 145,
      maxHeartRate: 172
    })
    expect(activity.track).toHaveLength(4)
    expect(activity.track[2].segment).toBe(1)
    expect(activity.analysis.splits).toHaveLength(2)
    expect(activity.analysis.bestEfforts.map(effort => effort.label)).toEqual(['1 km'])
    expect(activity.analysis.laps).toEqual([
      { number: 1, durationSeconds: 600, distanceMeters: 1000, paceSecondsPerKm: 600, avgHeartRate: 145, maxHeartRate: 172 },
      { number: 2, durationSeconds: 600, distanceMeters: 1000, paceSecondsPerKm: 600 }
    ])
  })

  it('imports indoor activity summaries without fabricating a route', () => {
    const activity = parseTcx(`<TrainingCenterDatabase><Activities><Activity Sport="Swimming"><Id>${start}</Id>
      <Lap StartTime="${start}"><TotalTimeSeconds>900</TotalTimeSeconds><DistanceMeters>1200</DistanceMeters></Lap>
      </Activity></Activities></TrainingCenterDatabase>`)
    expect(activity).toMatchObject({
      sport: 'swim', durationSeconds: 900, distanceMeters: 1200, track: [],
      analysis: { splits: [], bestEfforts: [], laps: [{ number: 1, durationSeconds: 900, distanceMeters: 1200 }] }
    })
  })

  it('rejects invalid XML declarations, oversized files, and invalid activity data', () => {
    expect(() => parseTcx('<!DOCTYPE x><TrainingCenterDatabase/>')).toThrow(/unsupported declarations/)
    expect(() => parseTcx('x'.repeat(10 * 1024 * 1024 + 1))).toThrow(/smaller than 10 MB/)
    expect(() => parseTcx('<TrainingCenterDatabase></TrainingCenterDatabase>')).toThrow(/at least one activity/)
    expect(() => parseTcx(`<TrainingCenterDatabase><Activities><Activity Sport="Running"><Id>${start}</Id><Lap><TotalTimeSeconds>0</TotalTimeSeconds></Lap></Activity></Activities></TrainingCenterDatabase>`)).toThrow(/invalid activity duration/)
    expect(() => parseTcx(`<TrainingCenterDatabase><Activity Sport="Running"></Activity><Activity Sport="Running"></Activity></TrainingCenterDatabase>`)).toThrow(/single activity/)
  })
})
