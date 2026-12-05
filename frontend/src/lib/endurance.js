export function paceSecondsPerKm(activity) {
  const distance = Number(activity?.distanceMeters)
  const duration = Number(activity?.durationSeconds)
  if (activity?.sport !== 'run' || !Number.isFinite(distance) || distance <= 0 || !Number.isFinite(duration) || duration <= 0) return null
  return duration / (distance / 1000)
}

export function formatPace(secondsPerKm) {
  if (!Number.isFinite(secondsPerKm) || secondsPerKm <= 0) return null
  const rounded = Math.round(secondsPerKm)
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')} /km`
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '–'
  const total = Math.round(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`
}

export function summarizeActivities(activities, { days = 90, now = Date.now() } = {}) {
  const cutoff = now - Math.max(1, Math.min(365, Number(days) || 90)) * 86_400_000
  const totals = { activities: 0, durationSeconds: 0, distanceMeters: 0 }
  const weeks = new Map()
  for (const activity of activities || []) {
    const startedAt = new Date(activity?.startedAt).getTime()
    if (!Number.isFinite(startedAt) || startedAt < cutoff || startedAt > now) continue
    const duration = Number(activity.durationSeconds)
    if (!Number.isFinite(duration) || duration < 0) continue
    const distance = Number(activity.distanceMeters)
    const meters = Number.isFinite(distance) && distance > 0 ? distance : 0
    totals.activities++
    totals.durationSeconds += duration
    totals.distanceMeters += meters

    const date = new Date(startedAt)
    const weekday = (date.getUTCDay() + 6) % 7
    date.setUTCHours(0, 0, 0, 0)
    date.setUTCDate(date.getUTCDate() - weekday)
    const weekStart = date.toISOString().slice(0, 10)
    const week = weeks.get(weekStart) || { weekStart, activities: 0, durationSeconds: 0, distanceMeters: 0 }
    week.activities++
    week.durationSeconds += duration
    week.distanceMeters += meters
    weeks.set(weekStart, week)
  }
  return { totals, weekly: [...weeks.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)) }
}

export function mergeActivitySummaries(primary, additional) {
  const totals = {
    activities: (primary?.totals?.activities || 0) + (additional?.totals?.activities || 0),
    durationSeconds: (primary?.totals?.durationSeconds || 0) + (additional?.totals?.durationSeconds || 0),
    distanceMeters: (primary?.totals?.distanceMeters || 0) + (additional?.totals?.distanceMeters || 0)
  }
  const weeks = new Map()
  for (const week of [...(primary?.weekly || []), ...(additional?.weekly || [])]) {
    const value = weeks.get(week.weekStart) || { weekStart: week.weekStart, activities: 0, durationSeconds: 0, distanceMeters: 0 }
    value.activities += week.activities
    value.durationSeconds += week.durationSeconds
    value.distanceMeters += week.distanceMeters
    weeks.set(week.weekStart, value)
  }
  return { totals, weekly: [...weeks.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart)) }
}
