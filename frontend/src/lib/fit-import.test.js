import { FitBaseType, FitEncoder } from 'fit-file-parser'
import { describe, expect, it } from 'vitest'
import { parseFit } from './fit-import.js'

const FIT_EPOCH = 631065600
const start = new Date('2026-03-01T08:00:00Z')
const fitTimestamp = Math.floor(start.getTime() / 1000) - FIT_EPOCH
const field = (number, baseType, value, size) => ({
  number, baseType, value, size: size || (baseType === FitBaseType.Uint8 || baseType === FitBaseType.Enum ? 1 : baseType === FitBaseType.Uint16 ? 2 : 4)
})
const sessionFields = () => [
  field(2, FitBaseType.Uint32, fitTimestamp),
  field(5, FitBaseType.Enum, 1),
  field(6, FitBaseType.Enum, 0),
  field(7, FitBaseType.Uint32, 3_600_000),
  field(8, FitBaseType.Uint32, 3_540_000),
  field(9, FitBaseType.Uint32, 5_000_000),
  field(16, FitBaseType.Uint8, 151),
  field(17, FitBaseType.Uint8, 183)
]

function activityFile({ sessions = 1, withRoute = true, omitDistance = false } = {}) {
  const encoder = new FitEncoder({ protocolVersion: 0x10, profileVersion: 2132 })
  encoder.writeMessage(0, [field(0, FitBaseType.Enum, 4)])
  for (let index = 0; index < sessions; index++) {
    const fields = sessionFields()
    encoder.writeMessage(18, omitDistance ? fields.filter(item => item.number !== 9) : fields)
  }
  encoder.writeMessage(19, [
    field(2, FitBaseType.Uint32, fitTimestamp),
    field(7, FitBaseType.Uint32, 1_800_000),
    field(8, FitBaseType.Uint32, 1_770_000),
    field(9, FitBaseType.Uint32, 2_500_000),
    field(15, FitBaseType.Uint8, 148),
    field(16, FitBaseType.Uint8, 170)
  ])
  if (withRoute) {
    for (const [seconds, lat, altitude] of [[0, 51.5, 0], [60, 51.51, 10]]) {
      encoder.writeMessage(20, [
        field(253, FitBaseType.Uint32, fitTimestamp + seconds),
        field(0, FitBaseType.Sint32, Math.round(lat * 2 ** 31 / 180)),
        field(1, FitBaseType.Sint32, Math.round(-0.1 * 2 ** 31 / 180)),
        field(2, FitBaseType.Uint16, (altitude + 500) * 5),
        field(3, FitBaseType.Uint8, 150),
        field(5, FitBaseType.Uint32, seconds * 3_000)
      ])
    }
  } else {
    encoder.writeMessage(20, [
      field(253, FitBaseType.Uint32, fitTimestamp + 60),
      field(5, FitBaseType.Uint32, 5_000_000)
    ])
  }
  return encoder.close()
}

describe('parseFit', () => {
  it('maps a single run, route records, heart rate and laps into activity analysis', async () => {
    const bytes = activityFile()
    const parsed = await parseFit(bytes.buffer, 'morning.fit')

    expect(parsed).toMatchObject({
      name: 'morning',
      sport: 'run',
      startedAt: start.toISOString(),
      durationSeconds: 3540,
      distanceMeters: 50_000,
      avgHeartRate: 151,
      maxHeartRate: 183,
      elevationGainMeters: 10,
      analysis: {
        laps: [{
          number: 1,
          durationSeconds: 1770,
          distanceMeters: 25_000,
          avgHeartRate: 148,
          maxHeartRate: 170
        }]
      }
    })
    expect(parsed.track).toHaveLength(2)
    expect(parsed.track[0].lat).toBeCloseTo(51.5, 5)
    expect(parsed.track[0].lon).toBeCloseTo(-0.1, 5)
    expect(parsed.track[1].lat).toBeCloseTo(51.51, 5)
    expect(parsed.track.map(point => point.ele)).toEqual([0, 10])
    expect(parsed.analysis.laps[0].paceSecondsPerKm).toBeCloseTo(70.8)
  })

  it('rejects multi-session files, corrupt CRCs and invalid input sizes', async () => {
    await expect(parseFit(activityFile({ sessions: 2 }).buffer)).rejects.toThrow(/single activity/)

    const corrupt = activityFile()
    corrupt[corrupt.length - 1] ^= 0xFF
    await expect(parseFit(corrupt.buffer)).rejects.toBeTruthy()
    await expect(parseFit(new ArrayBuffer(0))).rejects.toThrow(/smaller than 10 MB/)
    await expect(parseFit(new ArrayBuffer(10 * 1024 * 1024 + 1))).rejects.toThrow(/smaller than 10 MB/)
  })

  it('uses the last recorded distance when a session summary omits it', async () => {
    const bytes = activityFile({ withRoute: false, omitDistance: true })
    const parsed = await parseFit(bytes.buffer)
    expect(parsed.distanceMeters).toBe(50_000)
  })
})
