import { describe, expect, it } from 'vitest'
import { parseGpx, routePolylines } from './gpx.js'

const GPX = `<?xml version="1.0"?>
<gpx version="1.1" creator="openUltra">
  <trk><name>Morning &amp; easy</name><trkseg>
    <trkpt lat="51.5" lon="-0.1"><ele>10</ele><time>2025-03-10T08:00:00Z</time></trkpt>
    <trkpt lat="51.501" lon="-0.1"><ele>12</ele><time>2025-03-10T08:01:00Z</time></trkpt>
    <trkpt lat="51.502" lon="-0.1"><ele>11</ele><time>2025-03-10T08:02:00Z</time></trkpt>
  </trkseg></trk>
</gpx>`

describe('parseGpx', () => {
  it('reads named, timed routes and computes distance and elevation gain', () => {
    const activity = parseGpx(GPX)
    expect(activity.name).toBe('Morning & easy')
    expect(activity.startedAt).toBe('2025-03-10T08:00:00.000Z')
    expect(activity.durationSeconds).toBe(120)
    expect(activity.distanceMeters).toBeGreaterThan(220)
    expect(activity.distanceMeters).toBeLessThan(230)
    expect(activity.elevationGainMeters).toBe(2)
    expect(activity.track).toHaveLength(3)
  })

  it('rejects unsupported, empty, untimed and unsafe input', () => {
    expect(() => parseGpx('')).toThrow(/non-empty/)
    expect(() => parseGpx('<gpx></gpx>')).toThrow(/track segment/)
    expect(() => parseGpx(GPX.replace(/<time>.*?<\/time>/g, ''))).toThrow(/timestamps/)
    expect(() => parseGpx(GPX.replace('<gpx version', '<!DOCTYPE gpx><gpx version'))).toThrow(/declarations/)
  })

  it('rejects malformed coordinates and non-monotonic timestamps', () => {
    expect(() => parseGpx(GPX.replace('lat="51.5"', 'lat="91"'))).toThrow(/invalid track point/)
    expect(() => parseGpx(GPX.replace('2025-03-10T08:01:00Z', '2025-03-10T07:59:00Z'))).toThrow(/out of order/)
  })

  it('scales a route into a bounded SVG polyline', () => {
    const points = parseGpx(GPX).track
    const coordinates = routePolylines(points)[0].split(' ').map(point => point.split(',').map(Number))
    expect(coordinates).toHaveLength(3)
    expect(coordinates.flat().every(value => value >= 0 && value <= 300)).toBe(true)
    expect(routePolylines([])).toEqual([])
  })

  it('keeps disconnected GPX track segments separate when measuring and drawing routes', () => {
    const disconnected = GPX.replace(
      '<trkpt lat="51.502" lon="-0.1"><ele>11</ele><time>2025-03-10T08:02:00Z</time></trkpt>',
      '</trkseg><trkseg><trkpt lat="48.8" lon="2.3"><ele>11</ele><time>2025-03-10T08:02:00Z</time></trkpt><trkpt lat="48.801" lon="2.3"><ele>13</ele><time>2025-03-10T08:03:00Z</time></trkpt>'
    )
    const activity = parseGpx(disconnected)
    expect(activity.track[2].segment).toBe(1)
    expect(activity.distanceMeters).toBeLessThan(230)
    expect(routePolylines(activity.track)).toHaveLength(2)
  })
})
