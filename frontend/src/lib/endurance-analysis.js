import { distanceBetween } from './gpx.js'

const EFFORTS = [
  { distanceMeters: 1000, label: '1 km' },
  { distanceMeters: 5000, label: '5 km' },
  { distanceMeters: 10_000, label: '10 km' },
  { distanceMeters: 21_097.5, label: 'Half marathon' },
  { distanceMeters: 42_195, label: 'Marathon' }
]
const roundTenth = value => Math.round(value * 10) / 10

function timeAtDistance(points, target, from = 0) {
  let end = from
  while (end < points.length && points[end].distance < target) end++
  if (end === points.length) return null
  if (end === 0) return { time: points[0].time, index: 0 }
  const before = points[end - 1]
  const after = points[end]
  const span = after.distance - before.distance
  if (span <= 0) return { time: after.time, index: end }
  const fraction = (target - before.distance) / span
  return { time: before.time + fraction * (after.time - before.time), index: end }
}

function timedSegments(track) {
  const groups = new Map()
  for (const point of track || []) {
    const segment = Number(point?.segment) || 0
    const points = groups.get(segment) || []
    points.push(point)
    groups.set(segment, points)
  }
  const result = []
  for (const points of groups.values()) {
    let distance = 0
    let previous = null
    const timed = []
    for (const point of points) {
      const lat = Number(point?.lat)
      const lon = Number(point?.lon)
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
        previous = null
        continue
      }
      if (previous) distance += distanceBetween(previous, { lat, lon })
      const time = typeof point.time === 'number' ? point.time : Date.parse(point.time)
      if (Number.isFinite(time)) timed.push({ distance, time })
      previous = { lat, lon }
    }
    if (timed.length < 2) continue
    const baseDistance = timed[0].distance
    const series = []
    let lastTime = -Infinity
    for (const point of timed) {
      if (point.time <= lastTime) continue
      series.push({ distance: point.distance - baseDistance, time: point.time / 1000 })
      lastTime = point.time
    }
    if (series.length >= 2 && series[series.length - 1].distance > 0) result.push(series)
  }
  return result
}

export function analyzeRun(track) {
  const segments = timedSegments(track)
  const splits = []
  const best = new Map()
  for (const effort of EFFORTS) best.set(effort.distanceMeters, null)

  for (const points of segments) {
    let splitStart = 0
    let splitIndex = 0
    while ((splitIndex + 1) * 1000 <= points[points.length - 1].distance) {
      const endDistance = (splitIndex + 1) * 1000
      const startDistance = splitIndex * 1000
      const start = timeAtDistance(points, startDistance, splitStart)
      const end = timeAtDistance(points, endDistance, start?.index || 0)
      if (!start || !end || end.time <= start.time) break
      splits.push({
        km: splitIndex + 1,
        durationSeconds: roundTenth(end.time - start.time),
        paceSecondsPerKm: roundTenth(end.time - start.time)
      })
      splitStart = end.index
      splitIndex++
    }

    for (const effort of EFFORTS) {
      if (effort.distanceMeters > points[points.length - 1].distance) continue
      let endIndex = 1
      for (let startIndex = 0; startIndex < points.length - 1; startIndex++) {
        const target = points[startIndex].distance + effort.distanceMeters
        endIndex = Math.max(endIndex, startIndex + 1)
        const end = timeAtDistance(points, target, endIndex)
        if (!end) break
        endIndex = end.index
        const durationSeconds = end.time - points[startIndex].time
        if (durationSeconds <= 0) continue
        const current = best.get(effort.distanceMeters)
        if (!current || durationSeconds < current.durationSeconds) {
          best.set(effort.distanceMeters, { distanceMeters: effort.distanceMeters, durationSeconds: roundTenth(durationSeconds) })
        }
      }
    }
  }
  return {
    splits,
    bestEfforts: EFFORTS.map(effort => {
      const result = best.get(effort.distanceMeters)
      return result ? { ...result, label: effort.label } : null
    }).filter(Boolean)
  }
}
