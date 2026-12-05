import { formDays, formScore } from './daily-form.js'
import { isOn } from './modules.js'

const DAY_MS = 86_400_000
const isoAt = timestamp => new Date(timestamp).toISOString().slice(0, 10)
const addDays = (iso, count) => isoAt(Date.parse(`${iso}T12:00:00Z`) + count * DAY_MS)
const mean = values => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
const round1 = value => Math.round(value * 10) / 10
const mondayOf = iso => {
  const date = new Date(`${iso}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return isoAt(date.getTime())
}

function activityDay(activity) {
  if (typeof activity?.d === 'string') return activity.d
  const timestamp = Date.parse(activity?.startedAt || '')
  return Number.isFinite(timestamp) ? isoAt(timestamp) : null
}

function durationMinutes(activity) {
  const seconds = Number(activity?.durationSeconds)
  if (Number.isFinite(seconds) && seconds > 0) return seconds / 60
  const minutes = Number(activity?.min)
  return Number.isFinite(minutes) && minutes > 0 ? minutes : null
}

export function sessionLoad(activity) {
  const minutes = durationMinutes(activity)
  const rpe = Number(activity?.perceivedExertion)
  if (minutes == null || !Number.isInteger(rpe) || rpe < 1 || rpe > 10) return null
  return Math.round(minutes * rpe)
}

/**
 * Session-RPE load in arbitrary units: duration in minutes × the athlete's 1–10 effort rating.
 * The comparison is descriptive only; it is not a fitness, injury-risk, or medical score.
 */
export function trainingLoadSummary(activities, { today = isoAt(Date.now()) } = {}) {
  const recentFrom = addDays(today, -6)
  const baselineFrom = addDays(today, -34)
  const baselineTo = addDays(today, -7)
  let recentLoad = 0, baselineLoad = 0, recentRated = 0, baselineRated = 0
  let recentActivities = 0, baselineActivities = 0
  for (const activity of activities || []) {
    const date = activityDay(activity)
    if (!date || date > today || date < baselineFrom) continue
    const isRecent = date >= recentFrom
    if (isRecent) recentActivities++
    else if (date <= baselineTo) baselineActivities++
    const load = sessionLoad(activity)
    if (load == null) continue
    if (isRecent) { recentLoad += load; recentRated++ }
    else if (date <= baselineTo) { baselineLoad += load; baselineRated++ }
  }
  const baselineWeeklyLoad = round1(baselineLoad / 4)
  const recentLoadRounded = Math.round(recentLoad)
  const changePct = recentRated > 0 && baselineRated > 0 && baselineWeeklyLoad > 0
    ? Math.round((recentLoadRounded / baselineWeeklyLoad - 1) * 100)
    : null
  return {
    recentLoad: recentLoadRounded,
    baselineWeeklyLoad,
    changePct,
    recentRated,
    baselineRated,
    recentActivities,
    baselineActivities,
    trend: changePct == null ? null : changePct >= 20 ? 'higher' : changePct <= -20 ? 'lower' : 'similar'
  }
}

/** Weekly RPE load history with rating coverage, so unrated activities are visible rather than zeroed. */
export function trainingLoadHistory(activities, { today = isoAt(Date.now()), weeks = 6 } = {}) {
  const count = Math.max(1, Math.min(16, Math.trunc(Number(weeks)) || 6))
  const currentWeek = mondayOf(today)
  const history = Array.from({ length: count }, (_, index) => {
    const weekStart = addDays(currentWeek, (index - count + 1) * 7)
    return { weekStart, load: 0, activities: 0, rated: 0 }
  })
  const byWeek = new Map(history.map(week => [week.weekStart, week]))
  for (const activity of activities || []) {
    const date = activityDay(activity)
    if (!date || date > today) continue
    const week = byWeek.get(mondayOf(date))
    if (!week) continue
    week.activities++
    const load = sessionLoad(activity)
    if (load == null) continue
    week.load += load
    week.rated++
  }
  return history.map(week => ({
    ...week,
    load: Math.round(week.load),
    coveragePct: week.activities ? Math.round(week.rated / week.activities * 100) : null
  }))
}

/** A self-reported daily-form trend, separate from the activity-load estimate. */
export function readinessSummary(S, { today = isoAt(Date.now()) } = {}) {
  if (!isOn(S, 'health') || S?.dailyForm !== true) return { enabled: false, recentCount: 0, recentAverage: null, baselineCount: 0, baselineAverage: null, trend: null }
  const recentFrom = addDays(today, -6)
  const baselineFrom = addDays(today, -34)
  const baselineTo = addDays(today, -7)
  const recent = [], baseline = []
  for (const day of formDays(S)) {
    const score = formScore(day)
    if (score == null || day.d > today) continue
    if (day.d >= recentFrom) recent.push(score)
    else if (day.d >= baselineFrom && day.d <= baselineTo) baseline.push(score)
  }
  const recentAverage = mean(recent)
  const baselineAverage = mean(baseline)
  const delta = recentAverage == null || baselineAverage == null ? null : recentAverage - baselineAverage
  return {
    enabled: true,
    recentCount: recent.length,
    recentAverage: recentAverage == null ? null : round1(recentAverage),
    baselineCount: baseline.length,
    baselineAverage: baselineAverage == null ? null : round1(baselineAverage),
    trend: recent.length >= 2 && baseline.length >= 4
      ? delta <= -0.3 ? 'lower' : delta >= 0.3 ? 'higher' : 'similar'
      : null
  }
}
