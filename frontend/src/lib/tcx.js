import { distanceBetween } from './gpx.js'
import { analyzeRun } from './endurance-analysis.js'

const MAX_FILE_CHARS = 10 * 1024 * 1024
const MAX_TRACK_POINTS = 20_000
const MAX_LAPS = 500
const fail = message => { throw new Error(message) }

function decodeXmlText(value) {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, value) => String.fromCodePoint(parseInt(value, 16)))
    .replace(/&#(\d+);/g, (_, value) => String.fromCodePoint(Number(value)))
    .trim()
}

function textOf(content, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const value = new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}\\s*>`, 'i').exec(content)?.[1]
  return value == null ? null : decodeXmlText(value)
}

const timeOf = text => {
  const time = Date.parse(text || '')
  return Number.isFinite(time) ? time : null
}

function sportOf(value) {
  switch (String(value || '').toLowerCase()) {
    case 'running': return 'run'
    case 'biking': return 'ride'
    case 'swimming': return 'swim'
    case 'walking': return 'walk'
    case 'other': return 'other'
    default: return 'other'
  }
}

export function parseTcx(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_FILE_CHARS) fail('Choose a non-empty TCX file smaller than 10 MB.')
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail('This TCX file contains unsupported declarations.')
  if (!/<TrainingCenterDatabase(?:\s|>)/i.test(text)) fail('This file is not a TCX document.')
  const activityMatches = [...text.matchAll(/<Activity\b([^>]*)>([\s\S]*?)<\/Activity\s*>/gi)]
  if (activityMatches.length > 1) fail('Choose a TCX file with a single activity.')
  const activityMatch = activityMatches[0]
  if (!activityMatch) fail('This TCX file needs at least one activity.')

  const activityContent = activityMatch[2]
  const sport = sportOf(/\bSport\s*=\s*["']([^"']+)["']/i.exec(activityMatch[1])?.[1])
  const laps = [...activityContent.matchAll(/<Lap\b([^>]*)>([\s\S]*?)<\/Lap\s*>/gi)]
  if (laps.length > MAX_LAPS) fail('This TCX file has too many laps.')
  const lapAnalysis = laps.map((lap, index) => {
    const content = lap[2]
    const duration = Number(textOf(content, 'TotalTimeSeconds'))
    const distance = Number(textOf(content, 'DistanceMeters'))
    const hrContent = /<AverageHeartRateBpm\b[^>]*>([\s\S]*?)<\/AverageHeartRateBpm\s*>/i.exec(content)?.[1]
    const avgHeartRate = Number(textOf(hrContent || '', 'Value'))
    const maxContent = /<MaximumHeartRateBpm\b[^>]*>([\s\S]*?)<\/MaximumHeartRateBpm\s*>/i.exec(content)?.[1]
    const maxHeartRate = Number(textOf(maxContent || '', 'Value'))
    const durationSeconds = Number.isFinite(duration) && duration > 0 && duration <= 172_800 ? duration : null
    const distanceMeters = Number.isFinite(distance) && distance > 0 && distance <= 500_000 ? distance : null
    if (durationSeconds == null && distanceMeters == null) return null
    return {
      number: index + 1,
      ...(durationSeconds == null ? {} : { durationSeconds }),
      ...(distanceMeters == null ? {} : { distanceMeters }),
      ...(sport === 'run' && durationSeconds != null && distanceMeters != null ? { paceSecondsPerKm: durationSeconds * 1000 / distanceMeters } : {}),
      ...(Number.isFinite(avgHeartRate) && avgHeartRate >= 25 && avgHeartRate <= 250 ? { avgHeartRate } : {}),
      ...(Number.isFinite(maxHeartRate) && maxHeartRate >= 25 && maxHeartRate <= 250 ? { maxHeartRate } : {})
    }
  }).filter(Boolean)
  const track = []
  let routeDistanceMeters = 0
  let elevationGainMeters = 0
  let previousElevation = null
  for (const [segment, lap] of laps.entries()) {
    const lapContent = lap[2]
    const lapDistance = Number(textOf(lapContent, 'DistanceMeters'))
    if (Number.isFinite(lapDistance) && lapDistance > 0) routeDistanceMeters += lapDistance
    const trackContent = [...lapContent.matchAll(/<Track\b[^>]*>([\s\S]*?)<\/Track\s*>/gi)].map(match => match[1]).join('')
    const points = [...trackContent.matchAll(/<Trackpoint\b[^>]*>([\s\S]*?)<\/Trackpoint\s*>/gi)]
    for (const pointMatch of points) {
      if (track.length >= MAX_TRACK_POINTS) fail('This TCX file has too many track points.')
      const point = pointMatch[1]
      const time = timeOf(textOf(point, 'Time'))
      const position = /<Position\b[^>]*>([\s\S]*?)<\/Position\s*>/i.exec(point)?.[1]
      const latText = position == null ? null : textOf(position, 'LatitudeDegrees')
      const lonText = position == null ? null : textOf(position, 'LongitudeDegrees')
      if (latText == null && lonText == null) continue
      const lat = Number(latText)
      const lon = Number(lonText)
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) fail('This TCX file contains an invalid track point.')
      const altitudeText = textOf(point, 'AltitudeMeters')
      const ele = altitudeText == null ? null : Number(altitudeText)
      if (ele != null && (!Number.isFinite(ele) || ele < -500 || ele > 10_000)) fail('This TCX file contains an invalid elevation.')
      if (ele != null && previousElevation != null && ele > previousElevation) elevationGainMeters += ele - previousElevation
      if (ele != null) previousElevation = ele
      track.push({ lat, lon, ...(ele == null ? {} : { ele }), ...(time == null ? {} : { time }), ...(segment ? { segment } : {}) })
    }
  }

  let startedAt = timeOf(textOf(activityContent, 'Id'))
  if (startedAt == null) {
    for (const lap of laps) {
      startedAt = timeOf(/\bStartTime\s*=\s*["']([^"']+)["']/i.exec(lap[1])?.[1])
      if (startedAt != null) break
    }
  }
  const timed = track.filter(point => point.time != null)
  if (startedAt == null && timed.length) startedAt = timed[0].time
  if (startedAt == null) fail('This TCX file is missing the activity start time.')

  const lapSeconds = laps.reduce((sum, lap) => {
    const duration = Number(textOf(lap[2], 'TotalTimeSeconds'))
    return Number.isFinite(duration) && duration > 0 ? sum + duration : sum
  }, 0)
  const trackDuration = timed.length >= 2 ? (timed[timed.length - 1].time - timed[0].time) / 1000 : 0
  const durationSeconds = lapSeconds || trackDuration
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 172_800) fail('This TCX file has an invalid activity duration.')

  if (routeDistanceMeters <= 0 && track.length > 1) {
    for (let index = 1; index < track.length; index++) {
      if (track[index].segment === track[index - 1].segment) routeDistanceMeters += distanceBetween(track[index - 1], track[index])
    }
  }
  if (!Number.isFinite(routeDistanceMeters) || routeDistanceMeters < 0 || routeDistanceMeters > 500_000) fail('This TCX file has an invalid route distance.')
  const avgHeartRates = laps.map(lap => {
    const content = /<AverageHeartRateBpm\b[^>]*>([\s\S]*?)<\/AverageHeartRateBpm\s*>/i.exec(lap[2])?.[1]
    return Number(textOf(content || '', 'Value'))
  }).filter(value => Number.isFinite(value) && value >= 25 && value <= 250)
  const maxHeartRates = laps.map(lap => {
    const content = /<MaximumHeartRateBpm\b[^>]*>([\s\S]*?)<\/MaximumHeartRateBpm\s*>/i.exec(lap[2])?.[1]
    return Number(textOf(content || '', 'Value'))
  }).filter(value => Number.isFinite(value) && value >= 25 && value <= 250)
  const name = textOf(activityContent, 'Name')
  return {
    name: (name || '').slice(0, 120),
    sport,
    startedAt: new Date(startedAt).toISOString(),
    durationSeconds,
    distanceMeters: routeDistanceMeters || null,
    elevationGainMeters: elevationGainMeters || null,
    avgHeartRate: avgHeartRates.length ? avgHeartRates[0] : null,
    maxHeartRate: maxHeartRates.length ? Math.max(...maxHeartRates) : null,
    track,
    analysis: { ...(sport === 'run' ? analyzeRun(track) : { splits: [], bestEfforts: [] }), laps: lapAnalysis }
  }
}
