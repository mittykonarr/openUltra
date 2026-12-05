const MAX_FILE_CHARS = 10 * 1024 * 1024
const MAX_TRACK_POINTS = 20_000
const EARTH_RADIUS_METERS = 6_371_000

const fail = message => { throw new Error(message) }

function decodeXmlText(value) {
  return value
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim()
}

function radians(degrees) {
  return degrees * Math.PI / 180
}

export function distanceBetween(a, b) {
  const lat1 = radians(a.lat)
  const lat2 = radians(b.lat)
  const dLat = lat2 - lat1
  const dLon = radians(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, h)))
}

export function parseGpx(text) {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_FILE_CHARS) fail('Choose a non-empty GPX file smaller than 10 MB.')
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail('This GPX file contains unsupported declarations.')
  if (!/<gpx(?:\s|>)/i.test(text)) fail('This file is not a GPX document.')

  const points = []
  const pointPattern = /<trkpt\b([^>]*)>([\s\S]*?)<\/trkpt\s*>/gi
  const segments = [...text.matchAll(/<trkseg\b[^>]*>([\s\S]*?)<\/trkseg\s*>/gi)].map(match => match[1])
  if (!segments.length) fail('This GPX file needs at least one track segment.')
  for (const [segment, content] of segments.entries()) {
    pointPattern.lastIndex = 0
    let match
    while ((match = pointPattern.exec(content))) {
      if (points.length >= MAX_TRACK_POINTS) fail('This GPX file has too many track points.')
      const latText = /\blat\s*=\s*["']([^"']+)["']/i.exec(match[1])?.[1]
      const lonText = /\blon\s*=\s*["']([^"']+)["']/i.exec(match[1])?.[1]
      const lat = Number(latText)
      const lon = Number(lonText)
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lon) || lon < -180 || lon > 180) {
        fail('This GPX file contains an invalid track point.')
      }

      const eleText = /<ele\b[^>]*>([\s\S]*?)<\/ele\s*>/i.exec(match[2])?.[1]
      const timeText = /<time\b[^>]*>([\s\S]*?)<\/time\s*>/i.exec(match[2])?.[1]
      const ele = eleText == null ? null : Number(decodeXmlText(eleText))
      const time = timeText == null ? null : Date.parse(decodeXmlText(timeText))
      if (ele != null && (!Number.isFinite(ele) || ele < -500 || ele > 10_000)) fail('This GPX file contains an invalid elevation.')
      if (timeText != null && !Number.isFinite(time)) fail('This GPX file contains an invalid timestamp.')
      points.push({ lat, lon, ...(ele == null ? {} : { ele }), ...(time == null ? {} : { time }), ...(segment ? { segment } : {}) })
    }
  }

  if (points.length < 2) fail('This GPX file needs at least two track points.')
  const timed = points.filter(point => point.time != null)
  if (timed.length < 2) fail('This GPX file needs timestamps to calculate the activity duration.')
  const startedAt = timed[0].time
  const endedAt = timed[timed.length - 1].time
  const durationSeconds = (endedAt - startedAt) / 1000
  if (durationSeconds <= 0 || durationSeconds > 172_800) fail('This GPX file has an invalid activity duration.')
  if (timed.some((point, index) => index > 0 && point.time < timed[index - 1].time)) fail('This GPX file has timestamps out of order.')

  let distanceMeters = 0
  let elevationGainMeters = 0
  for (let index = 1; index < points.length; index++) {
    if (points[index].segment !== points[index - 1].segment) continue
    distanceMeters += distanceBetween(points[index - 1], points[index])
    const before = points[index - 1].ele
    const after = points[index].ele
    if (before != null && after != null && after > before) elevationGainMeters += after - before
  }
  if (distanceMeters <= 0 || distanceMeters > 500_000) fail('This GPX file has an invalid route distance.')

  const nameText = /<trk\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name\s*>/i.exec(text)?.[1]
    || /<metadata\b[^>]*>[\s\S]*?<name\b[^>]*>([\s\S]*?)<\/name\s*>/i.exec(text)?.[1]
  return {
    name: nameText ? decodeXmlText(nameText).slice(0, 120) : '',
    startedAt: new Date(startedAt).toISOString(),
    durationSeconds,
    distanceMeters,
    elevationGainMeters: elevationGainMeters || null,
    track: points
  }
}

export function routePolylines(track, { width = 300, height = 72, padding = 4 } = {}) {
  if (!Array.isArray(track) || track.length < 2) return []
  const lats = track.map(point => Number(point.lat))
  const lons = track.map(point => Number(point.lon))
  if (lats.some(value => !Number.isFinite(value)) || lons.some(value => !Number.isFinite(value))) return []
  const minLat = Math.min(...lats)
  const maxLat = Math.max(...lats)
  const minLon = Math.min(...lons)
  const maxLon = Math.max(...lons)
  const latRange = maxLat - minLat || 1e-9
  const lonRange = maxLon - minLon || 1e-9
  const scale = Math.min((width - padding * 2) / lonRange, (height - padding * 2) / latRange)
  const drawnWidth = lonRange * scale
  const drawnHeight = latRange * scale
  const offsetX = (width - drawnWidth) / 2
  const offsetY = (height - drawnHeight) / 2
  const segments = new Map()
  for (const point of track) {
    const segment = Number(point.segment) || 0
    const current = segments.get(segment) || []
    current.push(point)
    segments.set(segment, current)
  }
  return [...segments.values()].filter(points => points.length > 1).map(points => points.map(point => {
    const x = offsetX + (Number(point.lon) - minLon) * scale
    const y = height - offsetY - (Number(point.lat) - minLat) * scale
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' '))
}
