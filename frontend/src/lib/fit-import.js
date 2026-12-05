import FitParser from 'fit-file-parser'
import { distanceBetween } from './gpx.js'
import { analyzeRun } from './endurance-analysis.js'

const MAX_FILE_BYTES = 10 * 1024 * 1024
const MAX_TRACK_POINTS = 20_000
const MAX_LAPS = 500
const fail = message => { throw new Error(message) }

const SPORT_MAP = {
  running: 'run',
  cycling: 'ride',
  swimming: 'swim',
  walking: 'walk',
  hiking: 'hike',
  rowing: 'row'
}

function bounded(value, min, max) {
  return Number.isFinite(value) && value >= min && value <= max
}

function fitLaps(laps, sport) {
  if (!Array.isArray(laps)) return []
  if (laps.length > MAX_LAPS) fail('This FIT file has too many laps.')
  return laps.map((lap, index) => {
    const durationSeconds = Number(lap.total_timer_time ?? lap.total_elapsed_time)
    const distanceMeters = Number(lap.total_distance)
    const validDuration = bounded(durationSeconds, 0.001, 172_800)
    const validDistance = bounded(distanceMeters, 0.001, 500_000)
    if (!validDuration && !validDistance) return null
    const avgHeartRate = Number(lap.avg_heart_rate)
    const maxHeartRate = Number(lap.max_heart_rate)
    return {
      number: index + 1,
      ...(validDuration ? { durationSeconds } : {}),
      ...(validDistance ? { distanceMeters } : {}),
      ...(sport === 'run' && validDuration && validDistance ? { paceSecondsPerKm: durationSeconds * 1000 / distanceMeters } : {}),
      ...(bounded(avgHeartRate, 25, 250) ? { avgHeartRate } : {}),
      ...(bounded(maxHeartRate, 25, 250) ? { maxHeartRate } : {})
    }
  }).filter(Boolean)
}

export async function parseFit(buffer, name = '') {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength === 0 || buffer.byteLength > MAX_FILE_BYTES) {
    fail('Choose a non-empty FIT file smaller than 10 MB.')
  }
  const parsed = await new FitParser({ force: false, strict: true }).parseAsync(buffer)
  const sessions = parsed.sessions || []
  if (sessions.length !== 1) fail('Choose a FIT file with a single activity.')
  const session = sessions[0]
  const startedAt = session.start_time instanceof Date ? session.start_time : new Date(session.start_time)
  if (!Number.isFinite(startedAt.getTime())) fail('This FIT file is missing the activity start time.')
  const durationSeconds = Number(session.total_timer_time ?? session.total_elapsed_time)
  if (!bounded(durationSeconds, 0.001, 172_800)) fail('This FIT file has an invalid activity duration.')

  const sport = SPORT_MAP[session.sport] || 'other'
  const records = parsed.records || []
  if (records.length > MAX_TRACK_POINTS) fail('This FIT file has too many track points.')
  const track = []
  let elevationGainMeters = 0
  let previousElevation = null
  for (const record of records) {
    if (!Number.isFinite(record.position_lat) || !Number.isFinite(record.position_long)) continue
    const lat = Number(record.position_lat)
    const lon = Number(record.position_long)
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) fail('This FIT file contains an invalid track point.')
    const point = { lat, lon }
    if (record.altitude != null) {
      const elevation = Number(record.altitude)
      if (!bounded(elevation, -500, 10_000)) fail('This FIT file contains an invalid elevation.')
      point.ele = elevation
      if (previousElevation != null && elevation > previousElevation) elevationGainMeters += elevation - previousElevation
      previousElevation = elevation
    }
    if (record.timestamp instanceof Date && Number.isFinite(record.timestamp.getTime())) point.time = record.timestamp.getTime()
    track.push(point)
  }

  const rawDistance = Number(session.total_distance)
  let distanceMeters = bounded(rawDistance, 0.001, 500_000) ? rawDistance : null
  if (distanceMeters == null && records.length) {
    const lastDistance = Number(records[records.length - 1].distance)
    if (bounded(lastDistance, 0.001, 500_000)) distanceMeters = lastDistance
  }
  if (distanceMeters == null && track.length > 1) {
    distanceMeters = 0
    for (let index = 1; index < track.length; index++) distanceMeters += distanceBetween(track[index - 1], track[index])
    if (!bounded(distanceMeters, 0.001, 500_000)) fail('This FIT file has an invalid route distance.')
  }
  const avgHeartRate = Number(session.avg_heart_rate)
  const maxHeartRate = Number(session.max_heart_rate)
  const sessionAscent = Number(session.total_ascent)
  return {
    name: String(name).replace(/\.fit$/i, '').slice(0, 120),
    sport,
    startedAt: startedAt.toISOString(),
    durationSeconds,
    distanceMeters,
    elevationGainMeters: elevationGainMeters || (bounded(sessionAscent, 0, 100_000) ? sessionAscent : null),
    avgHeartRate: bounded(avgHeartRate, 25, 250) ? avgHeartRate : null,
    maxHeartRate: bounded(maxHeartRate, 25, 250) ? maxHeartRate : null,
    track,
    analysis: {
      ...(sport === 'run' ? analyzeRun(track) : { splits: [], bestEfforts: [] }),
      laps: fitLaps(parsed.laps, sport)
    }
  }
}
