import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, TextField } from '../components/ui.jsx'
import Icon from '../components/Icon.jsx'
import { distText } from '../components/ActivitySheet.jsx'
import { api } from '../lib/api.js'
import { t } from '../lib/i18n.js'
import { activitiesOf } from '../lib/activities.js'
import { adaptPlanForRecentAdherence, buildEndurancePlan, planAdherence, recentWeeklyRunDistance, workoutStepsForSession } from '../lib/endurance-plan.js'
import { readinessSummary, trainingLoadHistory, trainingLoadSummary } from '../lib/endurance-load.js'
import { runningWorkoutFileName, runningWorkoutFit } from '../lib/fit-workout.js'
import { useStore } from '../store/useStore.js'

const DAY_MS = 86_400_000
const isoAt = timestamp => new Date(timestamp).toISOString().slice(0, 10)
const mondayOf = iso => {
  const date = new Date(`${iso}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7) + 7)
  return isoAt(date.getTime())
}
const addDays = (iso, count) => isoAt(Date.parse(`${iso}T00:00:00Z`) + count * DAY_MS)
const todayISO = () => isoAt(Date.now())
const dateLabel = iso => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
const GOALS = [
  { value: '5k', label: '5K' },
  { value: '10k', label: '10K' },
  { value: 'half', label: 'Half marathon' },
  { value: 'marathon', label: 'Marathon' }
]
const STATUS = { completed: 'Completed', short: 'Short run', missed: 'Missed', today: 'Today', planned: 'Planned' }

export default function TrainingPlan() {
  const S = useStore(state => state.S)
  const user = useStore(state => state.user)
  const update = useStore(state => state.update)
  const navigate = useNavigate()
  const localActivities = useMemo(() => activitiesOf(S), [S.activities])
  const [remoteActivities, setRemoteActivities] = useState([])
  const [historyError, setHistoryError] = useState('')
  const activityLoadId = useRef(0)
  const loadActivities = useCallback(async () => {
    const requestId = ++activityLoadId.current
    if (!user) {
      setRemoteActivities([])
      setHistoryError('')
      return
    }
    setRemoteActivities([])
    setHistoryError('')
    try {
      const recentFrom = addDays(todayISO(), -34)
      const planStart = S.endurancePlan?.startDate
      const cutoff = planStart && planStart < recentFrom ? planStart : recentFrom
      const loaded = []
      let complete = false
      for (let offset = 0; offset < 2_000; offset += 100) {
        const result = await api(`/api/endurance/activities?limit=100&offset=${offset}`)
        if (requestId !== activityLoadId.current) return
        const page = Array.isArray(result.activities) ? result.activities : []
        loaded.push(...page)
        if (page.length < 100) {
          complete = true
          break
        }
        const oldest = page[page.length - 1]
        const oldestDate = oldest?.startedAt?.slice(0, 10)
        if (oldestDate && oldestDate <= cutoff) {
          complete = true
          break
        }
      }
      if (requestId === activityLoadId.current) {
        setRemoteActivities(loaded)
        if (!complete) throw new Error(t('Activity history exceeds the analysis limit; showing the newest 2,000 activities.'))
      }
    } catch (e) {
      if (requestId === activityLoadId.current) setHistoryError(e.message || t('Could not load synced activity history'))
    }
  }, [user?.id, S.endurancePlan?.startDate])
  useEffect(() => {
    loadActivities()
    return () => { activityLoadId.current++ }
  }, [loadActivities])
  const [goal, setGoal] = useState(() => S.endurancePlan?.goal || '5k')
  const [daysPerWeek, setDaysPerWeek] = useState(() => String(S.endurancePlan?.daysPerWeek || 3))
  const [weeklyKm, setWeeklyKm] = useState(() => S.endurancePlan?.baselineWeeklyKm == null ? '' : String(S.endurancePlan.baselineWeeklyKm))
  const [raceDate, setRaceDate] = useState(() => S.endurancePlan?.raceDate || '')
  const [error, setError] = useState('')
  const plan = S.endurancePlan?.sessions?.length ? S.endurancePlan : null
  const today = todayISO()
  const activities = useMemo(() => {
    const localById = new Map(localActivities.map(activity => [activity.id, activity]))
    const remoteIds = new Set(remoteActivities.map(activity => `ultra:${activity.id}`))
    const remote = remoteActivities.map(activity => ({
      ...activity,
      perceivedExertion: localById.get(`ultra:${activity.id}`)?.perceivedExertion
    }))
    return [...remote, ...localActivities.filter(activity => !remoteIds.has(activity.id))]
  }, [remoteActivities, localActivities])
  const suggestedKm = useMemo(() => recentWeeklyRunDistance(activities), [activities])
  const load = useMemo(() => trainingLoadSummary(activities, { today }), [activities, today])
  const loadHistory = useMemo(() => trainingLoadHistory(activities, { today }), [activities, today])
  const readiness = useMemo(() => readinessSummary(S, { today }), [S.dayForm, S.dailyForm, S.modules, today])
  const startDate = mondayOf(today)
  const earliestRace = addDays(startDate, 28)
  const latestRace = addDays(startDate, 140)
  const adherence = useMemo(() => planAdherence(plan, activities, { today }), [plan, activities, today])
  const weeks = useMemo(() => {
    const grouped = new Map()
    for (const session of plan?.sessions || []) {
      const current = grouped.get(session.weekStart) || { weekStart: session.weekStart, phase: session.phase, distanceKm: 0 }
      current.distanceKm += session.distanceKm
      grouped.set(session.weekStart, current)
    }
    return [...grouped.values()]
  }, [plan])
  const visibleSessions = adherence.sessions.filter(session => session.date >= addDays(today, -7) && session.date <= addDays(today, 14))

  useEffect(() => {
    if (!weeklyKm && suggestedKm != null) setWeeklyKm(String(suggestedKm))
  }, [weeklyKm, suggestedKm])
  useEffect(() => {
    if (!raceDate) setRaceDate(addDays(startDate, 84))
  }, [raceDate, startDate])

  const createPlan = event => {
    event.preventDefault()
    setError('')
    try {
      const next = buildEndurancePlan({ goal, raceDate, startDate, weeklyKm, daysPerWeek: Number(daysPerWeek) })
      update(state => { state.endurancePlan = next })
    } catch (e) {
      setError(t(e.message || 'Could not build this plan.'))
    }
  }
  const adaptPlan = () => {
    const next = adaptPlanForRecentAdherence(plan, activities, { today })
    if (next !== plan) update(state => { state.endurancePlan = next })
  }
  const canAdapt = plan && plan.sessions.some(session => session.weekStart === addDays(mondayOf(today), -7))
    && plan.adaptedThrough !== addDays(mondayOf(today), -7)
  const exportWorkout = session => {
    try {
      if (typeof URL.createObjectURL !== 'function') throw new Error(t('Workout download is unavailable in this browser.'))
      const file = new Blob([runningWorkoutFit(session)], { type: 'application/vnd.ant.fit' })
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = runningWorkoutFileName(session)
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch (e) {
      setError(t(e.message || 'Could not export this workout.'))
    }
  }

  return <>
    <div className="hdr">
      <div style={{ flex: 1 }}>
        <h1>{t('Running plan')}</h1>
        <div className="sub">{t('A transparent plan built from your recent running volume.')}</div>
      </div>
      <Icon name="figureRun" />
    </div>
    <p className="small muted">{t('Keep easy runs conversational. This plan is a guide, not medical advice; skip or shorten a session if you feel unwell or unusually fatigued.')}</p>
    <section className="card" aria-label={t('Load & readiness')}>
      <h2 style={{ marginTop: 0 }}>{t('Load & readiness')}</h2>
      <p className="small muted">{t('Session load is duration in minutes × your 1–10 effort rating, shown in arbitrary units. It is a transparent training signal, not a medical score.')}</p>
      <div className="small">
        <strong>{t('Recent 7-day load')}: {load.recentRated ? `${load.recentLoad} AU` : t('No effort-rated sessions in the last 7 days')}</strong>
        {load.baselineWeeklyLoad > 0 && <div>{t('Previous four-week weekly average')}: {load.baselineWeeklyLoad} AU</div>}
        {load.trend && <div>{t('Change from recent baseline')}: {load.changePct > 0 ? '+' : ''}{load.changePct}%</div>}
        {(load.recentActivities + load.baselineActivities) > 0
          ? <div className="muted">{t('Effort rated for {0} of {1} activities in the last 35 days.', load.recentRated + load.baselineRated, load.recentActivities + load.baselineActivities)}</div>
          : <div className="muted">{t('Rate effort after an activity to build a training-load trend.')}</div>}
      </div>
      <div style={{ marginTop: 12 }}>
        <div className="small muted" style={{ marginBottom: 6 }}>{t('Rated load by week')}</div>
        <div role="img" aria-label={t('Rated load by week')} className="row" style={{ alignItems: 'flex-end', gap: 8, height: 100 }}>
          {loadHistory.map(week => {
            const peak = Math.max(1, ...loadHistory.map(item => item.load))
            const barHeight = week.load ? Math.max(4, week.load / peak * 58) : 0
            return <div key={week.weekStart} title={`${dateLabel(week.weekStart)}: ${week.load} AU, ${t('{0} of {1} rated', week.rated, week.activities)}`} style={{ flex: 1, minWidth: 0, textAlign: 'center' }}>
              <div className="small muted" style={{ fontSize: 11 }}>{week.load || ''}</div>
              <div aria-hidden="true" style={{ height: 62, display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}>
                <div style={{ width: '65%', height: barHeight, minHeight: week.load ? 4 : 0, background: 'var(--accent)', borderRadius: '4px 4px 0 0' }} />
              </div>
              <div className="small muted" style={{ fontSize: 11 }}>{new Date(`${week.weekStart}T12:00:00Z`).toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' })}</div>
              <div className="small muted" style={{ fontSize: 10 }}>{week.rated}/{week.activities}</div>
            </div>
          })}
        </div>
      </div>
      <div className="small" style={{ marginTop: 10 }}>
        <strong>{t('Readiness check-ins')}</strong>
        {!readiness.enabled
          ? <div className="muted">{t('Turn on the Daily form in the Health module to include your self-reported check-ins.')}</div>
          : readiness.recentAverage == null
            ? <div className="muted">{t('No daily-form check-ins in the last 7 days.')}</div>
            : <>
              <div>{t('Last 7 days')}: {readiness.recentAverage}/5 ({readiness.recentCount} {t('check-ins')})</div>
              {readiness.baselineAverage != null && <div>{t('Previous four-week average')}: {readiness.baselineAverage}/5 ({readiness.baselineCount} {t('check-ins')})</div>}
              {readiness.trend && <div className="muted">{t('Self-reported signal')}: {t(readiness.trend)}</div>}
            </>}
        <div className="muted">{t('Check-ins summarize sleep, energy, soreness and stress. They are self-reported context, not medical advice.')}</div>
      </div>
      {historyError && <div role="alert" className="small" style={{ color: 'var(--red)', marginTop: 10 }}>
        {historyError} <Button variant="ghost" onClick={loadActivities}>{t('Retry')}</Button>
      </div>}
    </section>
    <section className="card">
      <h2 style={{ marginTop: 0 }}>{plan ? t('Adjust plan') : t('Build a plan')}</h2>
      <p className="small muted">{suggestedKm == null
        ? t('No recent running baseline found. Enter a typical weekly distance you can currently run comfortably.')
        : t('Your recent average is {0} per week; edit it if it does not reflect your current comfortable volume.', distText(S, suggestedKm))}</p>
      {error && <div role="alert" className="small" style={{ color: 'var(--red)', marginBottom: 8 }}>{error}</div>}
      <form onSubmit={createPlan} style={{ display: 'grid', gap: 10 }}>
        <label className="small">{t('Race goal')}
          <select className="field" value={goal} onChange={event => setGoal(event.target.value)}>
            {GOALS.map(item => <option key={item.value} value={item.value}>{t(item.label)}</option>)}
          </select>
        </label>
        <label className="small">{t('Race date')}
          <TextField type="date" min={earliestRace} max={latestRace} value={raceDate} required onChange={event => setRaceDate(event.target.value)} />
        </label>
        <div className="row" style={{ gap: 10 }}>
          <label className="small" style={{ flex: 1 }}>{t('Comfortable weekly distance')} (km)
            <TextField type="number" inputMode="decimal" min="1" max="300" step="0.5" value={weeklyKm} required onChange={event => setWeeklyKm(event.target.value)} />
          </label>
          <label className="small" style={{ flex: 1 }}>{t('Run days per week')}
            <select className="field" value={daysPerWeek} onChange={event => setDaysPerWeek(event.target.value)}>
              {[3, 4, 5, 6].map(days => <option key={days} value={days}>{days}</option>)}
            </select>
          </label>
        </div>
        <Button type="submit" variant="primary" icon="sparkles">{plan ? t('Replace plan') : t('Build plan')}</Button>
      </form>
    </section>
    {plan && <>
      <section className="card">
        <div className="row between">
          <h2 style={{ margin: 0 }}>{t('Plan overview')}</h2>
          <strong>{plan.goalKm} km · {plan.daysPerWeek} {t('days/week')}</strong>
        </div>
        <p className="small muted">{t('Race date')}: {dateLabel(plan.raceDate)} · {t('Starts')}: {dateLabel(plan.startDate)} · {t('Baseline')}: {distText(S, plan.baselineWeeklyKm)} / week</p>
        <p className="small">{adherence.adherence == null
          ? t('No planned sessions are due yet.')
          : t('Adherence') + ': ' + adherence.adherence + '% (' + adherence.due + ' ' + t('sessions due') + ')'}</p>
        <div className="small">
          {weeks.map(week => <div className="row between" key={week.weekStart} style={{ padding: '5px 0', borderTop: '1px solid var(--line)' }}>
            <span>{dateLabel(week.weekStart)} · {t(week.phase)}</span>
            <strong>{distText(S, week.distanceKm)}</strong>
          </div>)}
        </div>
      </section>
      {canAdapt && <section className="card">
        <div className="row between" style={{ gap: 12 }}>
          <div className="small">{t('Review last week’s completed runs before adjusting future volume.')}</div>
          <Button variant="ghost" onClick={adaptPlan}>{t('Adapt future weeks')}</Button>
        </div>
      </section>}
      <section className="card">
        <h2 style={{ marginTop: 0 }}>{t('Sessions')}</h2>
        {visibleSessions.length
          ? visibleSessions.map(session => {
            const steps = workoutStepsForSession(session)
            return <div key={session.id} style={{ padding: '8px 0', borderTop: '1px solid var(--line)' }}>
              <div className="row between small" style={{ gap: 10 }}>
                <span>{dateLabel(session.date)} · {t(session.type)} · {distText(S, session.distanceKm)}</span>
                <span className="muted">{t(STATUS[session.status])}</span>
              </div>
              {steps.length > 1 && <details className="small" style={{ marginTop: 5 }}>
                <summary>{t('Workout details')}</summary>
                {steps.map((step, index) => <div className="row between muted" key={`${index}-${step.name}`} style={{ paddingTop: 3 }}>
                  <span>{t(step.name)} · {t(step.guidance)}</span><span>{distText(S, step.distanceMeters / 1000)}</span>
                </div>)}
              </details>}
              {['planned', 'today'].includes(session.status) && <Button variant="ghost" style={{ marginTop: 5 }} onClick={() => exportWorkout(session)}>{t('Export FIT workout')}</Button>}
            </div>
          })
          : <p className="small muted">{t('No sessions in this window.')}</p>}
      </section>
    </>}
    <Button variant="ghost" icon="chevronLeft" onClick={() => navigate('/activities')}>{t('Back to activities')}</Button>
  </>
}
