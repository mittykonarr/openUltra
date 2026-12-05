const DAY_MS = 86_400_000
const GOALS = Object.freeze({ '5k': 5, '10k': 10, half: 21.1, marathon: 42.2 })
const DAY_PATTERNS = Object.freeze({
  3: [2, 4, 0],
  4: [1, 3, 5, 0],
  5: [1, 2, 4, 5, 0],
  6: [1, 2, 3, 5, 6, 0]
})
const isoAt = timestamp => new Date(timestamp).toISOString().slice(0, 10)
const mondayOf = iso => {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return isoAt(date.getTime())
}
const addDays = (iso, count) => isoAt(Date.parse(`${iso}T00:00:00Z`) + count * DAY_MS)
const round = value => Math.round(value * 10) / 10
const splitDistance = (meters, count) => {
  const each = Math.floor(meters / count)
  return Array.from({ length: count }, (_, index) => each + (index < meters % count ? 1 : 0))
}

export function workoutStepsForSession(session) {
  const distanceMeters = Math.round(Number(session?.distanceKm) * 1000)
  if (!Number.isInteger(distanceMeters) || distanceMeters < 100) return []
  if (session.type !== 'Steady intervals') {
    return [{ name: session.type || 'Run', distanceMeters, intensity: 'active', guidance: 'Conversational effort.' }]
  }
  const repeats = session.phase === 'Build' ? 5 : session.phase === 'Base' ? 4 : 3
  const warmup = Math.floor(distanceMeters * 0.25)
  const cooldown = Math.floor(distanceMeters * 0.2)
  const work = Math.floor(distanceMeters * (session.phase === 'Recovery' ? 0.3 : session.phase === 'Taper' ? 0.35 : 0.4))
  const recovery = distanceMeters - warmup - cooldown - work
  const workSteps = splitDistance(work, repeats)
  const recoverySteps = splitDistance(recovery, repeats - 1)
  const steps = [{ name: 'Warm up', distanceMeters: warmup, intensity: 'warmup', guidance: 'Easy warm-up.' }]
  for (let index = 0; index < repeats; index++) {
    steps.push({ name: 'Work interval', distanceMeters: workSteps[index], intensity: 'interval', guidance: 'Controlled steady effort; finish able to continue.' })
    if (index < repeats - 1) steps.push({ name: 'Easy recovery', distanceMeters: recoverySteps[index], intensity: 'rest', guidance: 'Easy jog or walk.' })
  }
  steps.push({ name: 'Cool down', distanceMeters: cooldown, intensity: 'cooldown', guidance: 'Easy cool-down.' })
  return steps
}

export function recentWeeklyRunDistance(activities, { now = Date.now(), weeks = 4 } = {}) {
  const cutoff = now - weeks * 7 * DAY_MS
  let total = 0
  let found = false
  for (const activity of activities || []) {
    if (activity?.sport !== 'run') continue
    const startedAt = activity.startedAt ? Date.parse(activity.startedAt) : Date.parse(`${activity.d}T12:00:00Z`)
    const distanceMeters = Number(activity.distanceMeters ?? Number(activity.km) * 1000)
    if (!Number.isFinite(startedAt) || startedAt < cutoff || startedAt > now || !Number.isFinite(distanceMeters) || distanceMeters <= 0) continue
    total += distanceMeters
    found = true
  }
  return found ? round(total / 1000 / weeks) : null
}

export function buildEndurancePlan({ goal = '5k', raceDate, startDate, weeklyKm, daysPerWeek = 3, id = 'endurance-plan' } = {}) {
  const goalKm = GOALS[goal]
  const baseKm = Number(weeklyKm)
  const start = mondayOf(startDate || isoAt(Date.now()))
  const weeks = Math.floor((Date.parse(`${raceDate}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / (7 * DAY_MS))
  if (!goalKm || !Number.isFinite(baseKm) || baseKm <= 0 || baseKm > 300) throw new Error('Enter a positive weekly running distance and a supported goal.')
  if (!Number.isInteger(daysPerWeek) || !DAY_PATTERNS[daysPerWeek]) throw new Error('Choose 3 to 6 running days per week.')
  if (!Number.isInteger(weeks) || weeks < 4 || weeks > 20) throw new Error('Choose a race date 4 to 20 weeks after the plan start.')

  const sessions = []
  let volume = baseKm
  for (let week = 0; week < weeks; week++) {
    if (week > 0) {
      if (week === weeks - 2) volume *= 0.75
      else if (week === weeks - 1) volume *= 0.7
      else if (week % 4 === 3) volume *= 0.85
      else volume *= 1.08
    }
    volume = round(volume)
    const phase = week >= weeks - 2 ? 'Taper' : week % 4 === 3 ? 'Recovery' : week < Math.ceil(weeks * 0.4) ? 'Base' : 'Build'
    const days = DAY_PATTERNS[daysPerWeek]
    const longRun = round(Math.min(volume * 0.35, goalKm * (goalKm > 30 ? 0.72 : 0.9)))
    const quality = daysPerWeek >= 3 ? round(volume * 0.25) : 0
    const easyEach = round(Math.max(0, volume - longRun - quality) / (days.length - 2 || 1))
    for (let index = 0; index < days.length; index++) {
      const day = days[index]
      const type = day === 0 ? 'Long run' : index === 1 && daysPerWeek >= 3 ? 'Steady intervals' : 'Easy run'
      const distanceKm = day === 0 ? longRun : type === 'Steady intervals' ? quality : easyEach
      const session = {
        id: `${id}-${week}-${day}`,
        week,
        weekStart: addDays(start, week * 7),
        date: addDays(start, week * 7 + (day === 0 ? 6 : day - 1)),
        phase,
        type,
        distanceKm,
        effort: type === 'Steady intervals'
          ? 'Easy warm-up, then controlled steady efforts with easy recoveries; finish feeling able to continue.'
          : 'Conversational effort. Keep it comfortable; do not make up missed distance.'
      }
      sessions.push(session)
    }
  }
  return {
    id,
    goal,
    goalKm,
    raceDate,
    startDate: start,
    baselineWeeklyKm: round(baseKm),
    daysPerWeek,
    generatedAt: Date.now(),
    updatedAt: Date.now(),
    sessions,
    adaptedThrough: null
  }
}

export function planAdherence(plan, activities, { today = isoAt(Date.now()) } = {}) {
  const runsByDate = new Map()
  for (const activity of activities || []) {
    if (activity?.sport !== 'run') continue
    const date = activity.d || (activity.startedAt && isoAt(Date.parse(activity.startedAt)))
    if (!date) continue
    const distanceKm = Number(activity.distanceMeters ?? Number(activity.km) * 1000) / 1000
    const current = runsByDate.get(date) || 0
    if (Number.isFinite(distanceKm) && distanceKm > current) runsByDate.set(date, distanceKm)
  }
  const sessions = (plan?.sessions || []).map(session => {
    const actualKm = runsByDate.get(session.date) || 0
    const completed = actualKm > 0
    const status = completed
      ? actualKm >= session.distanceKm * 0.75 ? 'completed' : 'short'
      : session.date < today ? 'missed' : session.date === today ? 'today' : 'planned'
    return { ...session, actualKm, status }
  })
  const due = sessions.filter(session => ['completed', 'short', 'missed'].includes(session.status))
  const adherence = due.length
    ? Math.round(due.reduce((sum, session) => sum + (session.status === 'completed' ? 1 : session.status === 'short' ? 0.5 : 0), 0) / due.length * 100)
    : null
  return { sessions, due: due.length, adherence }
}

export function adaptPlanForRecentAdherence(plan, activities, { today = isoAt(Date.now()) } = {}) {
  if (!plan?.sessions?.length) return plan
  const currentWeek = mondayOf(today)
  const previousWeek = addDays(currentWeek, -7)
  if (plan.adaptedThrough === previousWeek) return plan
  const adherence = planAdherence(plan, activities, { today }).sessions.filter(session => session.weekStart === previousWeek)
  if (!adherence.length || adherence.some(session => session.status === 'planned' || session.status === 'today')) return plan
  const score = adherence.reduce((sum, session) => sum + (session.status === 'completed' ? 1 : session.status === 'short' ? 0.5 : 0), 0) / adherence.length
  const scale = score < 0.5 ? 0.9 : score < 0.8 ? 0.95 : 1
  return {
    ...plan,
    adaptedThrough: previousWeek,
    updatedAt: Date.now(),
    sessions: plan.sessions.map(session => session.weekStart > previousWeek && session.weekStart >= currentWeek
      ? { ...session, distanceKm: round(session.distanceKm * scale) }
      : session)
  }
}
